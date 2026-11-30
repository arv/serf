"""Save the RGBA bytes on stdin as an AVIF: encode.py WIDTH HEIGHT OUT

For opaque textures: the alpha is dropped. Color is kept at full
resolution (4:4:4), since these textures tint the ground and walls, and
halving it would smear one blade's color into the next.
"""

import sys

from PIL import Image

width, height, out = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
picture = Image.frombytes('RGBA', (width, height), sys.stdin.buffer.read())
picture.convert('RGB').save(
    out, format='AVIF', quality=70, subsampling='4:4:4', speed=4
)
