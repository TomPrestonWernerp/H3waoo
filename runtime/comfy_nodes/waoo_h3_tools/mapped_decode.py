"""Disk-backed CPU buffers and framewise PixelShuffle; no changes to VAE math.

Uses the pinned MiniMaxH3_LatentUpscaler decode helpers for H3 packing and tiling.
"""
import math
import uuid
import weakref
from pathlib import Path


def disk_tensor(shape, directory):
    import torch
    root=Path(directory).resolve()
    if root.drive.lower()!='d:':raise ValueError('H3 decode buffers must remain on D:')
    root.mkdir(parents=True,exist_ok=True)
    file=root/f'waoo-h3-buffer-{uuid.uuid4().hex}.bin'
    tensor=torch.from_file(str(file),shared=True,size=math.prod(shape),dtype=torch.float32).reshape(shape)
    # The storage owns the mapping. Views keep it alive until the last consumer finishes.
    weakref.finalize(tensor.untyped_storage(),file.unlink,missing_ok=True)
    return tensor


def framewise_shuffle(packed, upscale, directory):
    import torch.nn.functional as F
    batch,channels,frames,height,width=packed.shape
    if channels%(upscale*upscale):raise ValueError('Invalid packed RGB channel count')
    output=disk_tensor((batch,frames,height*upscale,width*upscale,channels//(upscale*upscale)),directory)
    for index in range(frames):
        output[:,index].copy_(F.pixel_shuffle(packed[:,:,index],upscale).movedim(1,-1))
    return output


class WaooH3VAEDecode:
    @classmethod
    def INPUT_TYPES(cls):
        return {'required':{'samples':('LATENT',),'vae':('VAE',),'tile_size':('INT',{'default':256,'min':256,'max':4096,'step':16}),'tile_overlap':('INT',{'default':64,'min':16,'max':1024,'step':16})}}

    RETURN_TYPES=('IMAGE',)
    FUNCTION='decode'
    CATEGORY='waoowaoo/H3'

    def decode(self,samples,vae,tile_size=256,tile_overlap=64):
        import sys
        import torch
        import nodes
        import folder_paths
        from comfy import model_management
        helper_class=nodes.NODE_CLASS_MAPPINGS.get('MiniMaxH3VAEDecodeFast')
        if helper_class is None:raise ValueError('Install the pinned ComfyUI-MiniMaxH3_LatentUpscaler node first')
        helper=sys.modules[helper_class.__module__]
        inner=helper._h3_video_vae(vae)
        video=helper._video_latent(samples)
        packed_channels,upscale=helper._decoder_channel_packing(inner)
        if upscale!=2:raise ValueError('Waoo disk-backed decode requires the X2 video VAE')
        saved={name:getattr(inner,name) for name in helper._H3_VAE_ATTRS}
        saved_channels=inner.decoder.out_channels
        saved_mean,saved_std=inner.pixel_mean,inner.pixel_std
        root=Path(folder_paths.get_temp_directory())/'waoo-h3-decode'
        try:
            inner.decoder.out_channels=packed_channels
            inner.tiling=True
            inner.tile_size=helper._snap_multiple(tile_size,helper._H3_TILE_MULTIPLE,helper._STOCK_TILE)
            inner.tile_overlap_min=helper._effective_overlap(inner.tile_size,tile_overlap)
            vae.throw_exception_if_invalid()
            with model_management.cuda_device_context(vae.device):
                memory=vae.memory_used_decode(video.shape,vae.vae_dtype)
                model_management.load_models_gpu([vae.patcher],memory_required=memory,force_full_load=vae.disable_offload)
                inner.pixel_mean=helper._expand_rgb_stat(inner.pixel_mean,packed_channels)
                inner.pixel_std=helper._expand_rgb_stat(inner.pixel_std,packed_channels)
                packed=disk_tensor(inner.decode_output_shape(video.shape),root)
                inner.decode(video.to(device=vae.device,dtype=vae.vae_dtype),output_buffer=packed)
                vae.process_output(packed)
                images=framewise_shuffle(packed,upscale,root)
                del packed
            return (images.reshape(-1,images.shape[-3],images.shape[-2],images.shape[-1]),)
        finally:
            inner.decoder.out_channels=saved_channels
            inner.pixel_mean,inner.pixel_std=saved_mean,saved_std
            for name,value in saved.items():setattr(inner,name,value)
