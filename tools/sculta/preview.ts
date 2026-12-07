// Сравнение пропов: текущие (верхний ряд) и сделанные в Sculta (нижний), в том же масштабе, что в игре.
// npm run dev → http://localhost:5174/sculta-preview.html  (?rot=N — поворот моделей, 0..7)
import Phaser from "phaser";
import { makeSliceProps } from "../../src/propVox";
import { makePropArt, loadPropFiles, PROP_ART } from "../../src/propArt";
import grass from "../../src/tiles/t_grass.png";
import genFlat from "../../src/build/generator.png";

const SV_SCALE = 1.6, ROT = Number(new URLSearchParams(location.search).get("rot")) || 0;
class S extends Phaser.Scene {
  preload() { loadPropFiles(this); this.load.image("grass", grass); this.load.image("gen_flat", genFlat); }
  create() {
    const W = 520, H = 300;
    this.add.tileSprite(0, 0, W, H, "grass").setOrigin(0).setTileScale(0.5);
    makePropArt(this);
    const SV = makeSliceProps(this);
    const sv = (name: string, x: number, y: number, f = ROT) => { const o = SV[name]; this.add.image(x, y, "sv_" + name, f).setDisplaySize(o.w * SV_SCALE, o.h * SV_SCALE).setOrigin(o.x, o.y).setDepth(y); };
    const flat = (name: keyof typeof PROP_ART, x: number, y: number) => { const [w, h] = PROP_ART[name]; this.add.image(x, y, "prop_" + name).setDisplaySize(w, h).setOrigin(0.5, 0.9).setDepth(y); };
    const lbl = (t: string, x: number, y: number) => this.add.text(x, y + 6, t, { fontSize: "9px", color: "#fff", stroke: "#000", strokeThickness: 3 }).setOrigin(0.5, 0).setDepth(9999);
    // верх: что в игре сейчас
    flat("barrel", 40, 110); lbl("barrel", 40, 110);
    flat("barrel_blue", 90, 110); lbl("barrel_blue", 90, 110);
    sv("gas_cyl", 150, 110); lbl("gas_cyl", 150, 110);
    sv("fuel_pump", 210, 110); lbl("fuel_pump", 210, 110);
    sv("valve", 275, 110); lbl("valve", 275, 110);
    sv("hay_round", 340, 110); lbl("hay_round", 340, 110);
    this.add.image(430, 112, "gen_flat").setScale(0.33).setOrigin(0.5, 0.9); lbl("generator (art)", 430, 112);
    // низ: Sculta
    sv("sc_barrel", 60, 250); lbl("sc_barrel", 60, 250);
    sv("sc_barrel", 110, 250, (ROT + 3) % 8);
    sv("sc_generator", 200, 250); lbl("sc_generator", 200, 250);
    sv("sc_generator", 290, 250, (ROT + 3) % 8);
    sv("sc_tank", 400, 250); lbl("sc_tank", 400, 250);
    sv("sc_tank", 470, 230, (ROT + 2) % 8);
    this.cameras.main.setZoom(2).centerOn(W / 2, H / 2);
  }
}
new Phaser.Game({ type: Phaser.WEBGL, width: 1040, height: 600, backgroundColor: "#222", scene: S, pixelArt: false });
