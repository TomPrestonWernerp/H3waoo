from .mapped_decode import WaooH3VAEDecode
from .speech_check import WaooH3SpeechCheck,WaooH3DialoguePrompt

NODE_CLASS_MAPPINGS={'WaooH3VAEDecode':WaooH3VAEDecode,'WaooH3SpeechCheck':WaooH3SpeechCheck,'WaooH3DialoguePrompt':WaooH3DialoguePrompt}
NODE_DISPLAY_NAME_MAPPINGS={'WaooH3VAEDecode':'Waoo H3 X2 Decode · D-drive buffers','WaooH3SpeechCheck':'Waoo H3 原生对白自检','WaooH3DialoguePrompt':'Waoo H3 固定对白提示词'}
