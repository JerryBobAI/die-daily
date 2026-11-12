#!/usr/bin/env python3
"""DieDaily 封面素材合成:从巡检截图帧出 itch 封面 + CrazyGames 三件套。

素材源(frames/,electron 巡检通道抓帧的拷贝,自包含):
  death-clean-2560x1384.png  无 HUD 干净死亡帧(CrazyGames 封面用,禁标题外文字)
  death-hud-2560x1384.png    带 HUD + SPIKED 章死亡帧(itch 封面用,itch 无禁文字规则)

产出(按平台子目录):
  itch/cover-630x500.png
  crazygames/cover-1920x1080.png / cover-800x1200.png / cover-800x800.png
"""
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import os

HERE = os.path.dirname(os.path.abspath(__file__))
FRAMES = os.path.join(HERE, "frames")
ITCH = os.path.join(HERE, "itch")
CG = os.path.join(HERE, "crazygames")

CLEAN = Image.open(os.path.join(FRAMES, "death-clean-2560x1384.png")).convert("RGB")
HUD = Image.open(os.path.join(FRAMES, "death-hud-2560x1384.png")).convert("RGB")

INK = (13, 13, 13)        # UI 黑(与游戏 vignette 暗部一致)
PAPER = (250, 250, 250)
RED = (226, 59, 66)       # FLIP=DEATH / 刺阵红
WHITE = (255, 255, 255)

FONT_PATH = "/System/Library/Fonts/Menlo.ttc"
BOLD_INDEX = 1  # Menlo.ttc: 0=Regular 1=Bold


def font(size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONT_PATH, size, index=BOLD_INDEX)


def spaced_text(draw, xy, text, f, fill, tracking=0, anchor_center=False, stroke_width=0, stroke_fill=None):
    """逐字符绘制模拟 letterSpacing(游戏 UI 是宽字距 monospace)。"""
    widths = [draw.textbbox((0, 0), ch, font=f)[2] - draw.textbbox((0, 0), ch, font=f)[0] or f.size * 0.6 for ch in text]
    total = sum(widths) + tracking * (len(text) - 1)
    x, y = xy
    if anchor_center:
        x -= total / 2
    for ch, w in zip(text, widths):
        draw.text((x, y), ch, font=f, fill=fill, stroke_width=stroke_width, stroke_fill=stroke_fill)
        x += w + tracking
    return total


def burst(draw, cx, cy, r_inner, r_outer, n=8, width=6, color=RED):
    """八角星芒(游戏死亡爆闪的放射线造型,做品牌点缀非文字)。"""
    import math
    for i in range(n):
        a = math.pi * 2 * i / n
        x1, y1 = cx + r_inner * math.cos(a), cy + r_inner * math.sin(a)
        x2, y2 = cx + r_outer * math.cos(a), cy + r_outer * math.sin(a)
        draw.line([(x1, y1), (x2, y2)], fill=color, width=width)


def crop_center(img, target_ratio, subject_x=1280):
    """按目标宽高比裁满高度,窗口中心对准主体(默认爆闪主体 x=1280)。"""
    w, h = img.size
    cw = int(h * target_ratio)
    left = max(0, min(w - cw, subject_x - cw // 2))
    return img.crop((left, 0, left + cw, h))


def stamp_patch():
    """从带 HUD 帧裁 SPIKED 原章(黑背景边距+羽化边缘),贴到干净帧不露补丁痕。

    章在源帧 bbox≈(2048,288)-(2528,454),右缘贴帧边;两帧场景渲染确定性一致,
    同位贴补无痕;异位贴补(黑山体区域)靠羽化软化边界。
    """
    box = (1990, 230, 2560, 520)
    patch = HUD.crop(box).convert("RGBA")
    w, h = patch.size
    mask = Image.new("L", (w, h), 0)
    dm = ImageDraw.Draw(mask)
    dm.rectangle((30, 30, w - 1, h - 1), fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(12))
    patch.putalpha(mask)
    return patch


STAMP = stamp_patch()


# 三张 CG 封面统一带 SPIKED 章(用户裁决 2026-11-12):章是游戏内 UI 截图内容而非营销
# 文字,死亡主题的最强视觉信号;若 CrazyGames QA 按文字拒审,回退 = 注释掉贴章两行重跑
STAMPED = CLEAN.copy()
STAMPED.paste(STAMP, (1990, 230), STAMP)  # 原位贴补:两帧场景渲染确定性一致,无痕

# ---- CrazyGames 1920x1080:带章场景 16:9(裁窗右对齐保章完整)+ 左上白字黑描边标题 ----
c = STAMPED.crop((100, 0, 2560, 1384)).resize((1920, 1080), Image.LANCZOS)
d = ImageDraw.Draw(c)
spaced_text(d, (44, 46), "DieDaily", font(88), WHITE, tracking=4, stroke_width=10, stroke_fill=INK)
c.save(os.path.join(CG, "cover-1920x1080.png"))
print("cover-1920x1080.png", c.size)

# ---- CrazyGames 800x1200:上黑底标题+SPIKED 章 / 下场景 ----
v = Image.new("RGB", (800, 1200), INK)
dv = ImageDraw.Draw(v)
spaced_text(dv, (400, 150), "DieDaily", font(108), WHITE, tracking=4, anchor_center=True)
stamp_big = STAMP.resize((int(STAMP.width * 0.65), int(STAMP.height * 0.65)), Image.LANCZOS)
v.paste(stamp_big, (400 - stamp_big.width // 2, 282), stamp_big)  # 收进黑底区(底边 282+188=470<480 分界线)
scene_v = crop_center(CLEAN, 800 / 720).resize((800, 720), Image.LANCZOS)
v.paste(scene_v, (0, 480))
v.save(os.path.join(CG, "cover-800x1200.png"))
print("cover-800x1200.png", v.size)

# ---- CrazyGames 800x800:上黑底标题 / 下带章场景(裁窗右对齐保章完整) ----
s = Image.new("RGB", (800, 800), INK)
ds = ImageDraw.Draw(s)
spaced_text(ds, (400, 58), "DieDaily", font(84), WHITE, tracking=3, anchor_center=True)
scene_s = STAMPED.crop((652, 0, 2560, 1384)).resize((800, 580), Image.LANCZOS)
s.paste(scene_s, (0, 220))
s.save(os.path.join(CG, "cover-800x800.png"))
print("cover-800x800.png", s.size)

# ---- itch 630x500:顶条(DieDaily + FLIP=DEATH)/ 带 SPIKED 章场景 / 底条 slogan ----
# itch 无禁文字规则,死亡盖章是核心记忆点,场景帧用带章版(cover-death-30.png);
# 裁窗右对齐保证章完整入画(章贴原图右缘,居中窗会裁掉一半);
# 帧内开局教学文案缩放后不可读,残留轮廓反而强化「真实游戏截图」感
i = Image.new("RGB", (630, 500), INK)
di = ImageDraw.Draw(i)
spaced_text(di, (26, 14), "DieDaily", font(40), WHITE, tracking=2)
spaced_text(di, (400, 26), "FLIP = DEATH", font(19), RED, tracking=3)
w, h = HUD.size
cw = int(h * 630 / 396)
scene_i = HUD.crop((w - cw, 0, w, h)).resize((630, 396), Image.LANCZOS)
i.paste(scene_i, (0, 68))
spaced_text(di, (315, 465), "EVERY CRASH IS A HIGHLIGHT", font(15), WHITE, tracking=3, anchor_center=True)
i.save(os.path.join(ITCH, "cover-630x500.png"))
print("itch/cover-630x500.png", i.size)
