"""Train or export a local YOLOv8n UI element detector model to models/yolov8n_ui.pt (and .onnx if available)."""

from __future__ import annotations

import argparse
import shutil
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from ultralytics import YOLO


def generate_synthetic_ui_dataset(root: Path, train_count: int = 40, val_count: int = 10) -> Path:
    """Generate synthetic webpage UI screenshots with button/input/link bounding-box labels."""
    for split, count in (("train", train_count), ("val", val_count)):
        (root / "images" / split).mkdir(parents=True, exist_ok=True)
        (root / "labels" / split).mkdir(parents=True, exist_ok=True)
        rng = np.random.default_rng(42 if split == "train" else 99)

        for i in range(count):
            img = Image.new("RGB", (640, 640), (246, 248, 252))
            draw = ImageDraw.Draw(img)
            lines: list[str] = []

            for row in range(3):
                # Button (class 0)
                bx = int(rng.integers(24, 420))
                by = int(rng.integers(24 + row * 190, 90 + row * 190))
                bw = int(rng.integers(90, 170))
                bh = int(rng.integers(32, 46))
                draw.rounded_rectangle([bx, by, bx + bw, by + bh], radius=6, fill=(37, 99, 235))
                draw.text((bx + 12, by + 10), "Action", fill=(255, 255, 255))
                lines.append(
                    f"0 {(bx + bw / 2) / 640:.6f} {(by + bh / 2) / 640:.6f} {bw / 640:.6f} {bh / 640:.6f}"
                )

                # Input field (class 1)
                ix = int(rng.integers(24, 300))
                iy = int(rng.integers(100 + row * 190, 155 + row * 190))
                iw = int(rng.integers(190, 290))
                ih = int(rng.integers(32, 42))
                draw.rectangle(
                    [ix, iy, ix + iw, iy + ih],
                    fill=(255, 255, 255),
                    outline=(148, 163, 184),
                    width=2,
                )
                lines.append(
                    f"1 {(ix + iw / 2) / 640:.6f} {(iy + ih / 2) / 640:.6f} {iw / 640:.6f} {ih / 640:.6f}"
                )

            img.save(root / "images" / split / f"{i}.png")
            (root / "labels" / split / f"{i}.txt").write_text("\n".join(lines), encoding="utf-8")

    yaml_path = root / "data.yaml"
    yaml_path.write_text(
        f"path: {root}\n"
        "train: images/train\n"
        "val: images/val\n"
        "names:\n"
        "  0: button\n"
        "  1: input\n"
        "  2: link\n"
        "  3: checkbox\n"
        "  4: select\n"
        "  5: generic\n",
        encoding="utf-8",
    )
    return yaml_path


def main() -> int:
    parser = argparse.ArgumentParser(description="Train/export local YOLOv8n UI detector")
    parser.add_argument("--epochs", type=int, default=3)
    parser.add_argument("--imgsz", type=int, default=320)
    parser.add_argument("--out-dir", type=Path, default=Path("models"))
    args = parser.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        data_yaml = generate_synthetic_ui_dataset(tmp_path)
        model = YOLO("yolov8n.yaml")
        model.train(
            data=str(data_yaml),
            epochs=args.epochs,
            imgsz=args.imgsz,
            batch=8,
            verbose=False,
            plots=False,
            project=str(tmp_path),
            name="ui_run",
        )
        best_pt = tmp_path / "ui_run" / "weights" / "best.pt"
        target_pt = args.out_dir / "yolov8n_ui.pt"
        shutil.copy2(best_pt, target_pt)
        print(f"Saved {target_pt} ({target_pt.stat().st_size / (1024 * 1024):.2f} MB)")

        try:
            exported = YOLO(str(target_pt)).export(format="onnx", imgsz=args.imgsz, simplify=False)
            print(f"Exported ONNX: {exported}")
        except Exception as exc:
            print(f"ONNX export skipped ({type(exc).__name__}: {exc}); using .pt weights.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
