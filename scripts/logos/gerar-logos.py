"""Gera os assets derivados das logos do AlugApp a partir de assets/logos/.

Uso (na raiz do repo):
    python scripts/logos/gerar-logos.py .
    cd mobile && npx capacitor-assets generate --android --iconBackgroundColor "#004AAD"         --iconBackgroundColorDark "#004AAD" --splashBackgroundColor "#ffffff" --splashBackgroundColorDark "#111111"

Atenção: a etapa da og:image (public/conheca/compartilhar.jpg) cola a logo por cima
da imagem atual; rodar de novo é inofensivo (mesma posição), mas só faz sentido
se a logo mudar outra vez.
"""
import sys, os
from PIL import Image, ImageDraw

ROOT = sys.argv[1]
SRC = os.path.join(ROOT, 'assets', 'logos')
BLUE = (0, 74, 173, 255)

def src(name):
    return Image.open(os.path.join(SRC, name)).convert('RGBA')

def circle_cutout(img, shrink=2):
    """Remove o fundo fora do círculo (máscara antialiased, supersampling 4x)."""
    w, h = img.size
    s = 4
    mask = Image.new('L', (w * s, h * s), 0)
    ImageDraw.Draw(mask).ellipse((shrink * s, shrink * s, (w - shrink) * s - 1, (h - shrink) * s - 1), fill=255)
    mask = mask.resize((w, h), Image.LANCZOS)
    out = img.copy()
    out.putalpha(mask)
    return out

def save(img, rel, size=None):
    path = os.path.join(ROOT, rel)
    if size:
        img = img.resize((size, size), Image.LANCZOS)
    img.save(path, optimize=True)
    print('ok', rel, img.size)

logo_circle = circle_cutout(src('AlugApp_Logo_Circle.png'))
inv_circle = circle_cutout(src('AlugApp_LogoInvertida_Circle.png'))
raw_square = src('AlugApp_Logo_Raw Square.png')

# Versões transparentes guardadas junto das originais
save(logo_circle, 'assets/logos/AlugApp_Logo_Circle_Transparente.png')
save(inv_circle, 'assets/logos/AlugApp_LogoInvertida_Circle_Transparente.png')

# --- Web (public/) ---
def com_respiro(img, canvas=256, disco=196):
    """Disco centralizado com margem transparente: os cabeçalhos do app foram
    desenhados contando com esse respiro (header sem padding no desktop)."""
    out = Image.new('RGBA', (canvas, canvas), (0, 0, 0, 0))
    off = (canvas - disco) // 2
    out.alpha_composite(img.resize((disco, disco), Image.LANCZOS), (off, off))
    return out

save(com_respiro(logo_circle), 'public/AlugApp-Azul.png')
save(com_respiro(inv_circle), 'public/AlugApp-Branco.png')
for ico in ('public/Logo-AlugApp-Azul.ico', 'public/favicon.ico'):
    logo_circle.save(os.path.join(ROOT, ico), sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print('ok', ico)
save(raw_square, 'public/logo192.png', 192)
save(raw_square, 'public/logo512.png', 512)

# Imagem de compartilhamento (og:image): troca a marca antiga no canto superior esquerdo
og_path = os.path.join(ROOT, 'public/conheca/compartilhar.jpg')
og = Image.open(og_path).convert('RGB')
px = og.load()
bg = px[10, 10]
# posição/tamanho da marca no canto (24x24 em 64,32), medidos na imagem original
x0, y0 = 64, 32
d = 24
ImageDraw.Draw(og).rectangle((x0 - 2, y0 - 2, x0 + d + 1, y0 + d + 1), fill=bg)
og_rgba = og.convert('RGBA')
og_rgba.alpha_composite(inv_circle.resize((d, d), Image.LANCZOS), (x0, y0))
og_rgba.convert('RGB').save(og_path, quality=90, optimize=True)
print('ok compartilhar.jpg')

# --- Mobile (fontes do @capacitor/assets) ---
M = 'mobile/assets'
save(raw_square, f'{M}/icon-only.png', 1024)
# Adaptive icon: fundo azul + disco azul com a arte, dentro da zona segura (66/108)
fg = Image.new('RGBA', (1024, 1024), (0, 0, 0, 0))
art = 700
fg.alpha_composite(logo_circle.resize((art, art), Image.LANCZOS), ((1024 - art) // 2, (1024 - art) // 2))
save(fg, f'{M}/icon-foreground.png')
save(Image.new('RGBA', (1024, 1024), BLUE), f'{M}/icon-background.png')
for name, color in (('splash.png', (255, 255, 255, 255)), ('splash-dark.png', (17, 17, 17, 255))):
    sp = Image.new('RGBA', (2732, 2732), color)
    s = 600
    sp.alpha_composite(logo_circle.resize((s, s), Image.LANCZOS), ((2732 - s) // 2, (2732 - s) // 2))
    save(sp, f'{M}/{name}')
