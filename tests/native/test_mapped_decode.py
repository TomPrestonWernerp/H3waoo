import gc
import importlib.util
import tempfile
import unittest
from pathlib import Path
import torch
import torch.nn.functional as F

file=Path(__file__).resolve().parents[2]/'runtime/comfy_nodes/waoo_h3_tools/mapped_decode.py'
spec=importlib.util.spec_from_file_location('mapped_decode',file)
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)


class MappedDecodeTests(unittest.TestCase):
    def test_disk_backed_frame_shuffle_is_bit_exact_and_files_follow_tensor_storage_lifetime(self):
        with tempfile.TemporaryDirectory(dir='D:/MinMaxH3/temp') as root:
            packed=torch.randn(2,12,3,4,5)
            expected=F.pixel_shuffle(packed.permute(0,2,1,3,4).reshape(6,12,4,5),2).movedim(1,-1).reshape(2,3,8,10,3)
            actual=module.framewise_shuffle(packed,2,root)
            self.assertTrue(torch.equal(actual,expected))
            files=list(Path(root).glob('waoo-h3-buffer-*.bin'))
            self.assertEqual(len(files),1)
            view=actual.view(-1);del actual;gc.collect()
            self.assertTrue(files[0].exists())
            del view;gc.collect()
            self.assertFalse(files[0].exists())


if __name__=='__main__':unittest.main()
