# DieDaily W1 — 手感数值表（MECHANICS）

单页 2D 物理摩托闯关原型。无原作参照（从零造 demo），每个数值标注来源：
**REQUEST** = 需求规格原文给定；**ESTIMATED** = 原型自定估计值（可调）；
数值集中定义于 `src/constants.ts`，与 `mechanics.json` 一一对应。

## 世界与步进

| 数值 | 值 | 来源 |
|---|---|---|
| 物理步长 | 1/60 s（accumulator 固定步长） | REQUEST |
| 重力 | -10 m/s² | ESTIMATED（Box2D 默认量级） |
| 求解迭代 | 8 速度 / 3 位置 | ESTIMATED（planck 默认） |
| 视口竖向可见 | 9 m（像素比 = 屏高/9） | ESTIMATED |

## 摩托（chassis + 双轮，wheel joint 悬挂）

| 数值 | 值 | 来源 |
|---|---|---|
| 轮半径 | 0.42 m | ESTIMATED |
| 轴距（轮锚 x） | 前后各 ±0.62 m（1.24 m） | ESTIMATED |
| 轮锚 y（低于车心） | -0.30 m | ESTIMATED（抬高等效质心压 wheelie） |
| 车身碰撞盒 | 0.68×0.16 半尺寸 | ESTIMATED |
| 车身密度 | 2.8 | ESTIMATED |
| 轮密度 | 1.1 | ESTIMATED |
| 轮摩擦 | 1.5（地形 0.9，混合后 ≈1.16） | ESTIMATED |
| 悬挂 frequencyHz | 4.5 | REQUEST（起步值） |
| 悬挂 dampingRatio | 0.6 | REQUEST（起步值） |
| 顶速（电机转速） | -33 rad/s ≈ 13.9 m/s（y-up 世界前进为负） | ESTIMATED；自测实测 3 s 冲 26.2 m、顶速 14.1 m/s |
| 倒车转速 | +19 rad/s ≈ 8 m/s | ESTIMATED |
| 驱动扭矩（后轮） | 8 N·m | ESTIMATED（贴摩擦极限 μN≈13 N → 临界 5.5 N·m；30 时反扭矩导致后翻） |
| 空中俯仰扭矩 | 16 N·m（右=前倾，左=后倾） | REQUEST 语义 + ESTIMATED 强度 |
| 着地俯仰比例 | ×0.12 | ESTIMATED（0.3 时持续压头导致驱动轮卸载趴窝） |
| 骑手头部 sensor | 圆 r=0.13 @ chassis 局部 (0.05, 0.62) | ESTIMATED（跟随骑手渲染位置） |

## 操控

| 数值 | 值 | 来源 |
|---|---|---|
| 键位 | ArrowLeft=倒车/后倾；ArrowRight=油门/前倾 | REQUEST |
| 移动端 | 按住屏幕左/右半边 | REQUEST |
| 空中姿态 | 双键俯仰扭矩 + 两轮转速差反扭矩，无独立姿态键 | REQUEST |

## 死亡判定（任一触发）

| 数值 | 值 | 来源 |
|---|---|---|
| 尖刺接触 | 头部 sensor、车身、车轮任一碰尖刺 sensor 即死 | REQUEST（车轮为刺池合理性补充，ESTIMATED） |
| 尖刺伤害判定高度 | 0.3 m（视觉尖高 0.42，略矮宽容） | ESTIMATED |
| 坠落出界 | chassis 中心 y < killY（-12，关卡可覆盖） | REQUEST 语义 + ESTIMATED 阈值 |
| 翻覆 | |normalized angle| > 100° 持续 1.5 s | REQUEST |
| 自动重置 | 死亡后 0.45 s（spec ≤0.5 s，留判定帧余量） | REQUEST + 自测实测 0.47 s |
| 任意键立即重开 | dying 状态任意输入即刻重置 | REQUEST |
| 重生方式 | 整物理世界重建（ragdoll/爆闪随重建清除） | ESTIMATED（<5 ms，满足 <0.5 s） |

## 死亡表现

| 数值 | 值 | 来源 |
|---|---|---|
| ragdoll | 头/躯干/双臂/双腿 6 刚体 revolute 串联，限位角度 | REQUEST |
| 抛飞速度 | 躯干 = 车速×0.6 + (2.2, 4.6) m/s；头部 ×1.15/×1.25 | ESTIMATED（速度直设，冲量对小质量失控） |
| 爆闪 | 10 角星 + 12 放射线，R 0.3→1.6 m，0.45 s，红 #E53935 | REQUEST 语义 + ESTIMATED 时长 |
| vignette | 四边径向渐变 rgba(229,57,53,0.35)，死亡同帧出现，重生淡出 | REQUEST |
| DEATHS 计数 | 本关计数，过关清零 | REQUEST |

## 通关

| 数值 | 值 | 来源 |
|---|---|---|
| 旗 sensor | 0.55×1.05 半尺寸盒 @ 旗位 | ESTIMATED |
| 定格 | 0.5 s 后显示结算卡 | REQUEST |
| 结算卡 | LEVEL CLEAR / DEATHS n / TIME xx.x / NEXT LEVEL（任意键或点按钮） | REQUEST |
| 第 5 关通关 | ALL CLEAR + RETRY 重玩全部 | REQUEST |
| 计时 | 关内秒表，死亡重置时清零 | ESTIMATED（速通语义） |

## 关卡（5 关，手工）

| 关 | 长度 | 内容 |
|---|---|---|
| 1 THROTTLE | 55 m ≈3 屏 | 平地直线，熟悉油门（REQUEST） |
| 2 HILLS | 72 m ≈4 屏 | 缓坡上下，最大坡高 2.6 m / 坡度 ≈9°（REQUEST） |
| 3 THE GAP | 72 m ≈4 屏 | 6.5 m gap + 尖刺池（池深 -5.5），起跳坡 +9°；自测满油门可过（REQUEST） |
| 4 SEESAW | 76 m ≈4.5 屏 | 7 m 跷跷板横跨尖刺坑，限位 ±17°，板端搭对岸（REQUEST：跷跷板选项） |
| 5 GAUNTLET | 100 m ≈6 屏 | 15° 大坡 + gap + 12 m 窄桥（厚 0.3 m，桥下尖刺）+ gap 连段（REQUEST） |

## 相机

| 数值 | 值 | 来源 |
|---|---|---|
| 前瞻 | vx × 0.38 s | ESTIMATED |
| 跟随收敛 | 横向 6.5 /s，纵向 2.4 /s（指数 damp） | ESTIMATED |
| 车屏位 | 中心下方（camY = chassisY + 1.1） | ESTIMATED |

## 视觉（严格三彩）

| 项 | 值 | 来源 |
|---|---|---|
| 背景 | #FFFFFF | REQUEST |
| 地形/剪影 | #111111，顶面平直，梯形条带深 10 m | REQUEST |
| 尖刺 | #E53935 等腰三角连续排布，底宽 0.55 / 高 0.42 | REQUEST + ESTIMATED 尺寸 |
| 终点旗 | 杆黑 2.1 m，旗面绿白格 3×2（#43A047/白）0.92×0.6 | REQUEST |
| UI | ui-monospace 加粗全大写：TIME 左 / LEVEL x/5 中 / DEATHS 右 | REQUEST |
| 摩托 | 黑剪影 + 白镂空（轮辐 3 根、减震斜线 2、座下镂空块） | REQUEST |

## 音频

无（REQUEST：本原型不含任何音频）。
