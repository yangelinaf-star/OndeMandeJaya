"""Export the team's trained YOLO segmentation checkpoint for the browser."""

from argparse import ArgumentParser
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory
import json
import os


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("checkpoint", type=Path, help="The supplied best.pt or best.pt.zip file")
    source = parser.parse_args().checkpoint.expanduser().resolve(strict=True)

    os.environ.setdefault("YOLO_AUTOINSTALL", "false")
    import onnx
    from ultralytics import YOLO

    size = 640
    destination = Path(__file__).resolve().with_name("models")
    destination.mkdir(exist_ok=True)

    with TemporaryDirectory(prefix="export-", dir=destination) as temporary:
        checkpoint = Path(temporary) / "best.pt"
        copyfile(source, checkpoint)
        model = YOLO(checkpoint, task="segment")
        labels = [model.names[index] for index in range(len(model.names))]
        exported = Path(model.export(
            format="onnx", device="cpu", imgsz=size, opset=17, simplify=False, dynamic=False, nms=False,
        ))
        graph = onnx.load(exported).graph
        boxes, prototypes = graph.output
        box_dimensions = [dim.dim_value for dim in boxes.type.tensor_type.shape.dim]
        mask_channels = prototypes.type.tensor_type.shape.dim[1].dim_value
        if len(box_dimensions) != 3 or box_dimensions[:2] != [1, 4 + len(labels) + mask_channels]:
            raise ValueError("The checkpoint did not export the expected YOLO segmentation output.")

        manifest = Path(temporary) / "manifest.json"
        manifest.write_text(json.dumps({
            "size": size,
            "labels": labels,
            "boxOutput": boxes.name,
        }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        exported.replace(destination / "best.onnx")
        manifest.replace(destination / manifest.name)

    print(f"Browser model saved in {destination}")


if __name__ == "__main__":
    main()
