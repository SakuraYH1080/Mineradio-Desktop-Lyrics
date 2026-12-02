"""Generate the app and tray PNG/ICO sizes from the RGBA app.png master."""
from pathlib import Path
from io import BytesIO
import json
import struct

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / 'public/icons'
APP_SIZES = (16, 20, 24, 32, 40, 48, 64, 128, 256)
TRAY_SIZES = (16, 20, 24, 32, 40, 48, 64)


def dib(image):
    """32-bit bottom-up DIB plus a real 1-bit AND mask for small ICO entries."""
    width, height = image.size
    raw = image.tobytes('raw', 'BGRA')
    stride = width * 4
    pixels = b''.join(raw[row*stride:(row+1)*stride] for row in reversed(range(height)))
    mask_stride = ((width + 31) // 32) * 4
    alpha = image.getchannel('A')
    mask = bytearray(mask_stride * height)
    for y in range(height):
        for x in range(width):
            if alpha.getpixel((x, y)) == 0:
                mask[(height-1-y)*mask_stride + x//8] |= 0x80 >> (x % 8)
    header = struct.pack('<IIIHHIIIIII', 40, width, height*2, 1, 32, 0,
                         len(pixels)+len(mask), 0, 0, 0, 0)
    return header + pixels + bytes(mask)


def write_ico(file, images):
    payloads = []
    for image in images:
        if image.width == 256:
            data = BytesIO()
            image.save(data, format='PNG')
            payloads.append(data.getvalue())
        else:
            payloads.append(dib(image))
    offset = 6 + 16 * len(images)
    entries = []
    for image, data in zip(images, payloads):
        entries.append(struct.pack('<BBBBHHII', image.width % 256, image.height % 256,
                                   0, 0, 1, 32, len(data), offset))
        offset += len(data)
    file.write_bytes(struct.pack('<HHH', 0, 1, len(images)) + b''.join(entries) + b''.join(payloads))


def main():
    master = ICONS / 'app.png'
    with Image.open(master) as source:
        if source.mode != 'RGBA' or source.size != (1024, 1024):
            raise ValueError('Expected a 1024×1024 RGBA master at public/icons/app.png')
        scaled = {size: source.resize((size, size), Image.Resampling.LANCZOS) for size in APP_SIZES}
    for image in scaled.values():
        alpha = image.getchannel('A')
        # Treat one-step alpha artifacts as transparent for the legacy ICO mask.
        image.putalpha(alpha.point(lambda opacity: 0 if opacity == 1 else opacity))
    for name, sizes in [('app', APP_SIZES), ('tray', TRAY_SIZES)]:
        images = [scaled[size] for size in sizes]
        for image in images:
            image.save(ICONS / f'{name}-{image.width}.png')
        write_ico(ICONS / (name + '.ico'), images)
    scaled[64].save(ICONS / 'tray.png')

    # Show the small icons at their actual pixel sizes on both surfaces.
    preview = Image.new('RGB', (880, 390), '#E9E7F1')
    draw = ImageDraw.Draw(preview)
    preview.paste(scaled[256], (23, 65), scaled[256])
    draw.text((28, 24), 'Mineradio Desktop Lyrics', fill='#252238')
    draw.text((28, 340), '1024px RGBA master', fill='#575169')
    for top, background, foreground, name in [(20, '#F8F7FC', '#252238', 'Light surface'),
                                               (205, '#20212A', '#F7F6FC', 'Dark surface')]:
        draw.rounded_rectangle((305, top, 859, top+165), radius=18, fill=background)
        draw.text((325, top+12), name+' - icons below are actual pixels', fill=foreground)
        for index, size in enumerate((16, 20, 24, 32)):
            x = 402 + index*105
            draw.text((x, top+35), str(size)+'px', fill=foreground)
            for y in (top+60, top+112):
                preview.paste(scaled[size], (x, y), scaled[size])
        draw.text((325, top+63), 'App', fill=foreground)
        draw.text((325, top+115), 'Tray', fill=foreground)
    preview.save(ICONS / 'icon-preview.png')
    print(json.dumps({'source':master.relative_to(ROOT).as_posix(), 'appPng':1024,
                      'appIcoSizes':APP_SIZES, 'trayPng':64,
                      'trayIcoSizes':TRAY_SIZES}))


if __name__ == '__main__':
    main()
