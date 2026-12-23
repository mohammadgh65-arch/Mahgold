from PIL import Image
import numpy as np
import cv2

src = "storefront-v2/grok_1797711581684.jpg"
dst = "mahgold-logo-transparent.png"

im = Image.open(src).convert("RGB")
rgb = np.asarray(im, dtype=np.uint8)
hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
sat = hsv[:, :, 1].astype(np.float32)
val = hsv[:, :, 2].astype(np.float32)

# The source JPG contains a neutral gray checkerboard. Gold lettering and
# ornamentation are chromatic; derive alpha from chroma, retaining original RGB.
# A soft transition avoids a hard fringe around antialiased gold edges.
alpha = np.clip((sat - 7.0) / 30.0, 0.0, 1.0)
# Keep very bright, slightly warm gold highlights where JPEG compression
# has reduced saturation, but do not retain neutral checkerboard whites.
warm = (rgb[:, :, 0].astype(np.int16) > rgb[:, :, 2].astype(np.int16) + 10)
highlight = warm & (val > 190) & (sat > 4)
alpha[highlight] = np.maximum(alpha[highlight], 0.35)

# Remove tiny isolated JPEG noise, without changing logo RGB values.
alpha_u8 = np.clip(alpha * 255.0, 0, 255).astype(np.uint8)
alpha_u8 = cv2.GaussianBlur(alpha_u8, (3, 3), 0.45)

rgba = np.dstack((rgb, alpha_u8))
Image.fromarray(rgba, "RGBA").save(dst, optimize=True)
print(f"created={dst} size={im.size} alpha_pixels={(alpha_u8 < 250).sum()}")
