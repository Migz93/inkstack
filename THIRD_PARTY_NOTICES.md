# Third-party notices

Inkstack redistributes the following fonts under the SIL Open Font License
1.1. The licence files include the upstream copyright notices.

| Font | Use | Licence |
| --- | --- | --- |
| [Atkinson Hyperlegible Next](https://github.com/googlefonts/atkinson-hyperlegible-next) | Screen renderer | [OFL](fonts/Atkinson-Hyperlegible-Next-OFL.txt) |
| [Barlow Condensed](https://github.com/jpt/barlow) | Screen renderer | [OFL](fonts/Barlow-Condensed-OFL.txt) |
| [Bitter](https://github.com/solmatas/BitterPro) | Screen renderer | [OFL](fonts/Bitter-OFL.txt) |
| [Inter](https://github.com/rsms/inter) | Admin web UI | [OFL](ui/public/licenses/Inter-OFL.txt) |
| [Manrope](https://github.com/sharanda/manrope) | Admin web UI | [OFL](ui/public/licenses/Manrope-OFL.txt) |

The renderer font files and licences were taken from the [Google Fonts
distribution at revision `3be84ec`](https://github.com/google/fonts/tree/3be84ecb1cb6f259e6766badc72d86fcb28f5232/ofl).
Vite distributes the UI licences with its built assets.

The EE04 firmware uses [Seeed_GFX2](https://github.com/Seeed-Studio/Seeed_GFX2)
under its upstream MIT and third-party terms and [PNGdec](https://github.com/bitbank2/PNGdec)
under Apache 2.0. The firmware build ships both upstream licence files alongside
its binaries. The FireBeetle firmware also uses PNGdec and adapts the
Waveshare EPD_7in3e driver. The Waveshare licence is included in the
bundled driver source.

Both bundled firmwares adapt [Seeed's XIAO DIY battery curve](https://github.com/Seeed-Projects/OSHW-reTerminal-Series-E-D/blob/a32b1ab74c58ceb3ad1f1ccac7f1f232cee0ba8e/examples/official/SenseCraft_HMI/src/boards/xiao_diy/config.h#L6-L37).
The [MIT licence](firmware/bundled/seeed-ee04/gdep073e01/Seeed-SenseCraft-HMI-LICENSE.txt)
is included alongside both firmware bundles.

Inkstack's six-colour processing in `src/generation/einkProcessorLab.ts`
draws on [E-Ink-Picture-Processor](https://github.com/asterias42/E-Ink-Picture-Processor).
The upstream licence follows.

MIT License

Copyright (c) 2025 asterias42

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
