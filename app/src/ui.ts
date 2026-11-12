/**
 * UI：顶栏 TIME: xx.x（左）/ LEVEL x/N（中）/ DEATHS: n（右）。
 * 等宽字体加粗全大写（REQUEST）。
 * 结算/死亡展示归 DOM 大图卡（game.ts ensureClearCard/ensureDeathCard）——
 * Pixi 结算卡已退役拆除（2026-11-08 深度审查：showSummary 无调用点、summary 永不显示，
 * 挂载的 onButtonPress/onVideoPress 成永不触发的死代码）
 */
import { Container, Text, TextStyle } from 'pixi.js';
import { LEVELS } from './levels';

export const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, 'Courier New', monospace";

const style = (size: number): TextStyle =>
  new TextStyle({
    fontFamily: MONO,
    fontSize: size,
    fontWeight: 'bold',
    fill: 0x111111,
    letterSpacing: 1,
  });

export class UI {
  root = new Container();
  timeText: Text;
  levelText: Text;
  deathsText: Text;

  constructor() {
    this.timeText = new Text({ text: 'TIME: 0.0', style: style(15) });
    this.timeText.position.set(30, 10);
    this.levelText = new Text({ text: `LEVEL 1/${LEVELS.length}`, style: style(15) });
    this.levelText.anchor.set(0.5, 0);
    this.deathsText = new Text({ text: 'DEATHS: 0', style: style(15) });
    this.deathsText.anchor.set(1, 0);
    this.root.addChild(this.timeText, this.levelText, this.deathsText);
  }

  layout(W: number, H: number) {
    // 窄屏（<500px）顶栏缩字号：TIME/LEVEL/DEATHS 三项+齿轮挤一行会互撞
    const fs = W < 500 ? 12 : 15;
    for (const t of [this.timeText, this.levelText, this.deathsText]) t.style.fontSize = fs;
    this.levelText.position.set(W / 2, 10);
    this.timeText.position.set(30, 10); // 内收离屏边远一点（2026-11-13 真机反馈）
    this.deathsText.position.set(W - 78, 10); // 右侧留 44px 给设置齿轮 + 内收（同一行，窄屏防重叠）
  }

  setTopbar(time: string, level: string, deaths: string) {
    this.timeText.text = `TIME: ${time}`;
    this.levelText.text = level;
    this.deathsText.text = `DEATHS: ${deaths}`;
  }
}
