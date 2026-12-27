#!/usr/bin/env python3
"""Uses CUDA for real: fills a block of graphics memory on the card and reads it back."""
import ctypes
import sys


def load():
    for name in ("libcuda.so.1", "/usr/lib/wsl/lib/libcuda.so.1"):
        try:
            return ctypes.CDLL(name)
        except OSError as e:
            error = e
    sys.exit(f"GPU-FAIL NVIDIA's CUDA library is not here: {error}")


cuda = load()


def call(name, *args):
    code = getattr(cuda, name)(*args)
    if code != 0:
        sys.exit(f"GPU-FAIL {name} returned error {code}")


device, context, memory = ctypes.c_int(), ctypes.c_void_p(), ctypes.c_uint64()
total, label = ctypes.c_size_t(), ctypes.create_string_buffer(100)
count = 1 << 20
call("cuInit", 0)
call("cuDeviceGet", ctypes.byref(device), 0)
call("cuDeviceGetName", label, 100, device)
call("cuDeviceTotalMem_v2", ctypes.byref(total), device)
call("cuCtxCreate_v2", ctypes.byref(context), 0, device)
call("cuMemAlloc_v2", ctypes.byref(memory), ctypes.c_size_t(count * 4))
call("cuMemsetD32_v2", memory, ctypes.c_uint(0xE11E), ctypes.c_size_t(count))
back = (ctypes.c_uint32 * count)()
call("cuMemcpyDtoH_v2", back, memory, ctypes.c_size_t(count * 4))
if any(v != 0xE11E for v in back):
    sys.exit("GPU-FAIL the card gave back the wrong data")
call("cuMemFree_v2", memory)
print(f"GPU-OK {label.value.decode()}, {total.value // 2**20} MiB")
