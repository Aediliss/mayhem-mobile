# NetRF with samples sent straight from the ring

`direct.patch` goes on [RocketGod-git/netrf-hackrf](https://github.com/RocketGod-git/netrf-hackrf), branch `netrf-auto`, commit
`5ffb29b` (GPL-2.0-or-later, as is the patch). It is the source of `web/assets/firmware/netrf_hrf1_pro_fast.chunk`, which the Firmware
tool offers for a HackRF Pro as a trial. **It has run in an emulator only until a line in `docs/ROADMAP.md` says otherwise.**

NetRF copies every sample twice (DMA into a 32 KB ring, then the processor into a USB block) and has two blocks of 4096 bytes. Here the
DMA writes each packet's samples where they are sent from, in four blocks of 8192 bytes that take the ring's place, so the processor only
writes headers. Replies to commands keep blocks of their own and are no longer left out when samples fill the link. When the host is too
slow, the bytes left out are counted exactly. The test pattern (command S) uses the same blocks. The banner ends in `direct 1`.

Build (Ubuntu's `gcc-arm-none-eabi`, `libnewlib-arm-none-eabi`, `lz4`):

```bash
git clone --branch netrf-auto --recurse-submodules https://github.com/RocketGod-git/netrf-hackrf && cd netrf-hackrf
git checkout 5ffb29b && git apply ../direct.patch
sed 's/@FLASH_MB_SIZE@/1/;s/@FLASH_MB_LIMIT_SIZE@/1/' firmware/flashsize.h.in > firmware/common/flashsize.h
mkdir build && cd build
cmake -DBOARD=PRALINE -DNETRF=1 -DFLASH_BYTES_LIMIT_SIZE=1048576 -DVERSION=netrf-direct1 ../firmware/hackrf_usb && make hackrf_usb_ram.bin
```

The chunk is `HRF1`, a length, and the LZ4 (`lz4 -9`) block of that image, as `tools/mayhem_image.py` there makes it.
`emulate.py` runs the built `rx_mode` in an emulated Cortex-M4 (`pip install unicorn`) with a sample source, a DMA and a USB host, and
checks every block, header and sample. `emulate_pattern.py` does the same for command S:

```bash
python3 emulate.py build/hackrf_usb_ram.elf 1294 20e6 43e6 8192 60000
```
