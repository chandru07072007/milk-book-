"""Train a tiny handwritten digit + dot/dash + noise CNN and export to ONNX."""

import gzip
import os
import struct
import time
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

MNIST_DIR = r"C:/Users/chand/.gemini/antigravity/brain/d829ea10-0cb2-44ba-b238-2efff16522be/scratch/mnist"
OUT_ONNX = os.path.join("public", "models", "milk_digits.onnx")

CLASSES = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "dot_dash", "noise"]


# ---------------------------------------------------------------------------
# Minimal ONNX Protobuf Writer (IR v7, Opset 13)
# ---------------------------------------------------------------------------
def _varint(val: int) -> bytes:
    if val < 0:
        val &= (1 << 64) - 1
    out = bytearray()
    while True:
        b = val & 0x7F
        val >>= 7
        if val:
            out.append(b | 0x80)
        else:
            out.append(b)
            break
    return bytes(out)


def _tag(field_no: int, wire_type: int) -> bytes:
    return _varint((field_no << 3) | wire_type)


def _f_varint(field_no: int, val: int) -> bytes:
    return _tag(field_no, 0) + _varint(val)


def _f_bytes(field_no: int, data: bytes) -> bytes:
    return _tag(field_no, 2) + _varint(len(data)) + data


def _f_str(field_no: int, text: str) -> bytes:
    return _f_bytes(field_no, text.encode("utf-8"))


def _attr_ints(name: str, values: list[int]) -> bytes:
    buf = bytearray()
    buf += _f_str(1, name)
    for v in values:
        buf += _f_varint(8, v)  # ints = 8
    buf += _f_varint(20, 7)  # INTS = 7
    return bytes(buf)


def _attr_int(name: str, value: int) -> bytes:
    buf = bytearray()
    buf += _f_str(1, name)
    buf += _f_varint(3, value)
    buf += _f_varint(20, 2)  # INT = 2
    return bytes(buf)


def _tensor_proto(name: str, arr: np.ndarray) -> bytes:
    arr = np.ascontiguousarray(arr, dtype=np.float32)
    buf = bytearray()
    for d in arr.shape:
        buf += _f_varint(1, int(d))
    buf += _f_varint(2, 1)  # FLOAT = 1
    buf += _f_str(8, name)
    buf += _f_bytes(9, arr.tobytes())
    return bytes(buf)


def _value_info_proto(name: str, dims: list[int | str]) -> bytes:
    shape_buf = bytearray()
    for d in dims:
        dim_buf = _f_varint(1, d) if isinstance(d, int) else _f_str(2, str(d))
        shape_buf += _f_bytes(1, dim_buf)
    tensor_type = _f_varint(1, 1) + _f_bytes(2, bytes(shape_buf))  # elem_type=FLOAT(1)
    type_proto = _f_bytes(1, tensor_type)
    return _f_str(1, name) + _f_bytes(2, type_proto)


def _node_proto(op_type: str, inputs: list[str], outputs: list[str], name: str, attrs=None) -> bytes:
    buf = bytearray()
    for inp in inputs:
        buf += _f_str(1, inp)
    for out in outputs:
        buf += _f_str(2, out)
    buf += _f_str(3, name)
    buf += _f_str(4, op_type)
    for attr in (attrs or []):
        buf += _f_bytes(5, attr)
    return bytes(buf)


def export_cnn_to_onnx(params: dict, out_path: str) -> None:
    nodes = [
        _node_proto(
            "Conv",
            ["input", "c1_w", "c1_b"],
            ["c1_out"],
            "conv1",
            [_attr_ints("kernel_shape", [3, 3]), _attr_ints("pads", [1, 1, 1, 1])],
        ),
        _node_proto("Relu", ["c1_out"], ["r1_out"], "relu1"),
        _node_proto(
            "MaxPool",
            ["r1_out"],
            ["p1_out"],
            "pool1",
            [_attr_ints("kernel_shape", [2, 2]), _attr_ints("strides", [2, 2])],
        ),
        _node_proto(
            "Conv",
            ["p1_out", "c2_w", "c2_b"],
            ["c2_out"],
            "conv2",
            [_attr_ints("kernel_shape", [3, 3]), _attr_ints("pads", [1, 1, 1, 1])],
        ),
        _node_proto("Relu", ["c2_out"], ["r2_out"], "relu2"),
        _node_proto(
            "MaxPool",
            ["r2_out"],
            ["p2_out"],
            "pool2",
            [_attr_ints("kernel_shape", [2, 2]), _attr_ints("strides", [2, 2])],
        ),
        _node_proto("Flatten", ["p2_out"], ["flat_out"], "flatten", [_attr_int("axis", 1)]),
        _node_proto("MatMul", ["flat_out", "fc1_w"], ["fc1_mm"], "fc1_matmul"),
        _node_proto("Add", ["fc1_mm", "fc1_b"], ["fc1_out"], "fc1_add"),
        _node_proto("Relu", ["fc1_out"], ["r3_out"], "relu3"),
        _node_proto("MatMul", ["r3_out", "fc2_w"], ["fc2_mm"], "fc2_matmul"),
        _node_proto("Add", ["fc2_mm", "fc2_b"], ["logits"], "fc2_add"),
    ]

    initializers = [
        _tensor_proto("c1_w", params["c1_w"]),
        _tensor_proto("c1_b", params["c1_b"]),
        _tensor_proto("c2_w", params["c2_w"]),
        _tensor_proto("c2_b", params["c2_b"]),
        _tensor_proto("fc1_w", params["fc1_w"]),
        _tensor_proto("fc1_b", params["fc1_b"]),
        _tensor_proto("fc2_w", params["fc2_w"]),
        _tensor_proto("fc2_b", params["fc2_b"]),
    ]

    graph = bytearray()
    for n in nodes:
        graph += _f_bytes(1, n)
    graph += _f_str(2, "milk_digits_cnn")
    for init in initializers:
        graph += _f_bytes(5, init)
    graph += _f_bytes(11, _value_info_proto("input", ["batch", 1, 28, 28]))
    graph += _f_bytes(12, _value_info_proto("logits", ["batch", len(CLASSES)]))

    opset = _f_str(1, "") + _f_varint(2, 13)
    model = bytearray()
    model += _f_varint(1, 7)  # ir_version = 7
    model += _f_str(2, "milk-record-trainer")
    model += _f_bytes(7, bytes(graph))
    model += _f_bytes(8, opset)

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "wb") as f:
        f.write(model)


# ---------------------------------------------------------------------------
# Dataset Generation (MNIST + Handwriting Fonts + Dash/Dot + Ruled Noise)
# ---------------------------------------------------------------------------
def load_mnist():
    def read_imgs(fname):
        with gzip.open(os.path.join(MNIST_DIR, fname), "rb") as f:
            return np.frombuffer(f.read(), np.uint8, offset=16).reshape(-1, 28, 28)

    def read_lbls(fname):
        with gzip.open(os.path.join(MNIST_DIR, fname), "rb") as f:
            return np.frombuffer(f.read(), np.uint8, offset=8)

    return (
        read_imgs("train-images-idx3-ubyte.gz"),
        read_lbls("train-labels-idx1-ubyte.gz"),
        read_imgs("t10k-images-idx3-ubyte.gz"),
        read_lbls("t10k-labels-idx1-ubyte.gz"),
    )


def center_crop_28(arr_u8: np.ndarray) -> np.ndarray:
    """Center a white-on-black glyph tightly into 20x20 inside 28x28 (matching inference)."""
    ys, xs = np.where(arr_u8 > 30)
    if len(xs) == 0:
        return np.zeros((28, 28), dtype=np.float32)
    x0, x1 = xs.min(), xs.max() + 1
    y0, y1 = ys.min(), ys.max() + 1
    crop = Image.fromarray(arr_u8[y0:y1, x0:x1])
    w, h = crop.size
    scale = 20.0 / max(w, h)
    nw = max(1, int(round(w * scale)))
    nh = max(1, int(round(h * scale)))
    resized = crop.resize((nw, nh), Image.Resampling.BILINEAR)
    canvas = Image.new("L", (28, 28), 0)
    canvas.paste(resized, ((28 - nw) // 2, (28 - nh) // 2))
    return np.asarray(canvas, dtype=np.float32) / 255.0


def augment_ballpoint_mnist(imgs_u8: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    out = np.empty((len(imgs_u8), 28, 28), dtype=np.float32)
    for i, img_u8 in enumerate(imgs_u8):
        im = Image.fromarray(img_u8)
        # Random thin stroke (MinFilter) or bold stroke (MaxFilter)
        mode = rng.random()
        if mode < 0.35:
            im = im.filter(ImageFilter.MinFilter(3))
        elif mode < 0.50:
            im = im.filter(ImageFilter.MaxFilter(3))
        # Random slight rotation (-14..+14 deg)
        angle = float(rng.uniform(-14, 14))
        if abs(angle) > 1.5:
            im = im.rotate(angle, resample=Image.Resampling.BILINEAR)
        arr = center_crop_28(np.asarray(im, dtype=np.uint8))
        # Contrast jitter
        gain = float(rng.uniform(0.75, 1.15))
        out[i] = np.clip(arr * gain, 0.0, 1.0)
    return out


def generate_synthetic_font_digits(count_per_digit: int, rng: np.random.Generator):
    font_names = [
        "Inkfree.ttf",
        "LHANDW.TTF",
        "segoepr.ttf",
        "segoesc.ttf",
        "comic.ttf",
        "arial.ttf",
        "calibri.ttf",
        "georgia.ttf",
    ]
    fonts = []
    for fn in font_names:
        path = os.path.join(r"C:\Windows\Fonts", fn)
        if os.path.exists(path):
            for sz in [26, 30, 34]:
                fonts.append(ImageFont.truetype(path, sz))

    imgs = []
    lbls = []
    for digit in range(10):
        ch = str(digit)
        for _ in range(count_per_digit):
            fnt = fonts[int(rng.integers(0, len(fonts)))]
            im = Image.new("L", (48, 48), 0)
            d = ImageDraw.Draw(im)
            d.text((12, 6), ch, fill=int(rng.integers(190, 255)), font=fnt)
            im = im.rotate(float(rng.uniform(-14, 14)), resample=Image.Resampling.BILINEAR)
            imgs.append(center_crop_28(np.asarray(im, dtype=np.uint8)))
            lbls.append(digit)
    return np.array(imgs, dtype=np.float32), np.array(lbls, dtype=np.int64)


def generate_dot_dash_samples(count: int, rng: np.random.Generator):
    """Generate class 10: notebook dashes ('9 - 2'), middots, and decimal dots."""
    imgs = np.zeros((count, 28, 28), dtype=np.float32)
    for i in range(count):
        im = Image.new("L", (28, 28), 0)
        d = ImageDraw.Draw(im)
        kind = rng.random()
        if kind < 0.65:
            # Horizontal or slightly tilted dash (centered into 20x20-like aspect)
            y1 = int(rng.integers(11, 16))
            y2 = y1 + int(rng.integers(-2, 3))
            x1 = int(rng.integers(4, 7))
            x2 = int(rng.integers(21, 25))
            w = int(rng.integers(2, 5))
            d.line([(x1, y1), (x2, y2)], fill=int(rng.integers(190, 255)), width=w)
        else:
            # Round dot / middot
            cx, cy = int(rng.integers(11, 17)), int(rng.integers(11, 17))
            r = int(rng.integers(3, 6))
            d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=int(rng.integers(190, 255)))
        imgs[i] = np.asarray(im, dtype=np.float32) / 255.0
    return imgs, np.full(count, 10, dtype=np.int64)


def generate_noise_samples(count: int, rng: np.random.Generator):
    """Generate class 11: faint speckles, vertical margin lines, blank patches."""
    imgs = np.zeros((count, 28, 28), dtype=np.float32)
    for i in range(count):
        im = Image.new("L", (28, 28), 0)
        d = ImageDraw.Draw(im)
        kind = rng.random()
        if kind < 0.35:
            # Blank or very faint background speckles
            pass
        elif kind < 0.7:
            # Thin vertical ruled edge line
            x = int(rng.integers(3, 25))
            d.line([(x, 0), (x + int(rng.integers(-1, 2)), 27)], fill=int(rng.integers(70, 150)), width=1)
        else:
            # Random tiny dots/smudge
            for _ in range(int(rng.integers(1, 5))):
                x, y = int(rng.integers(2, 26)), int(rng.integers(2, 26))
                d.point((x, y), fill=int(rng.integers(80, 180)))
        arr = np.asarray(im, dtype=np.float32) / 255.0
        arr += rng.uniform(0, 0.05, size=(28, 28)).astype(np.float32)
        imgs[i] = np.clip(arr, 0.0, 1.0)
    return imgs, np.full(count, 11, dtype=np.int64)


# ---------------------------------------------------------------------------
# Fast Vectorized NumPy CNN (im2col + Adam)
# ---------------------------------------------------------------------------
def im2col(x, kh, kw, pad=1):
    n, c, h, w = x.shape
    xp = np.pad(x, ((0, 0), (0, 0), (pad, pad), (pad, pad)), mode="constant")
    oh, ow = h + 2 * pad - kh + 1, w + 2 * pad - kw + 1
    # Strided view -> (n, c, kh, kw, oh, ow)
    s0, s1, s2, s3 = xp.strides
    windows = np.lib.stride_tricks.as_strided(
        xp, shape=(n, c, kh, kw, oh, ow), strides=(s0, s1, s2, s3, s2, s3)
    )
    return windows.transpose(0, 4, 5, 1, 2, 3).reshape(n * oh * ow, c * kh * kw)


def col2im(dcol, x_shape, kh, kw, pad=1):
    n, c, h, w = x_shape
    oh, ow = h + 2 * pad - kh + 1, w + 2 * pad - kw + 1
    dxp = np.zeros((n, c, h + 2 * pad, w + 2 * pad), dtype=np.float32)
    dwin = dcol.reshape(n, oh, ow, c, kh, kw).transpose(0, 3, 4, 5, 1, 2)
    for i in range(kh):
        for j in range(kw):
            dxp[:, :, i : i + oh, j : j + ow] += dwin[:, :, i, j, :, :]
    return dxp[:, :, pad : pad + h, pad : pad + w]


def conv_forward(x, w, b):
    n, c, h, w_dim = x.shape
    oc, _, kh, kw = w.shape
    cols = im2col(x, kh, kw, pad=1)
    w_mat = w.reshape(oc, -1).T
    out = cols @ w_mat + b
    out = out.reshape(n, h, w_dim, oc).transpose(0, 3, 1, 2)
    return out, (x, cols, w)


def conv_backward(dout, cache, compute_dx=True):
    x, cols, w = cache
    oc, c, kh, kw = w.shape
    dout_mat = dout.transpose(0, 2, 3, 1).reshape(-1, oc)
    db = dout_mat.sum(axis=0)
    dw = (cols.T @ dout_mat).T.reshape(oc, c, kh, kw)
    if not compute_dx:
        return None, dw, db
    dcols = dout_mat @ w.reshape(oc, -1)
    dx = col2im(dcols, x.shape, kh, kw, pad=1)
    return dx, dw, db


def maxpool2_forward(x):
    n, c, h, w = x.shape
    xr = x.reshape(n, c, h // 2, 2, w // 2, 2).transpose(0, 1, 2, 4, 3, 5).reshape(n, c, h // 2, w // 2, 4)
    idx = xr.argmax(axis=-1)
    out = xr.max(axis=-1)
    return out, (x.shape, idx)


def maxpool2_backward(dout, cache):
    x_shape, idx = cache
    n, c, h, w = x_shape
    dxr = np.zeros((n, c, h // 2, w // 2, 4), dtype=np.float32)
    grid = np.indices((n, c, h // 2, w // 2))
    dxr[grid[0], grid[1], grid[2], grid[3], idx] = dout
    return dxr.reshape(n, c, h // 2, w // 2, 2, 2).transpose(0, 1, 2, 4, 3, 5).reshape(x_shape)


def train():
    t0 = time.time()
    rng = np.random.default_rng(42)

    print("Loading MNIST...")
    tr_imgs, tr_lbls, te_imgs, te_lbls = load_mnist()

    # Use 14,000 MNIST train samples + ballpoint augmentations + 5,000 font samples + dash/noise
    idx = rng.choice(len(tr_imgs), size=14000, replace=False)
    x_mnist = augment_ballpoint_mnist(tr_imgs[idx], rng)
    y_mnist = tr_lbls[idx].astype(np.int64)

    x_fonts, y_fonts = generate_synthetic_font_digits(500, rng)
    x_dash, y_dash = generate_dot_dash_samples(2000, rng)
    x_noise, y_noise = generate_noise_samples(2000, rng)

    x_train = np.concatenate([x_mnist, x_fonts, x_dash, x_noise], axis=0)[:, None, :, :]
    y_train = np.concatenate([y_mnist, y_fonts, y_dash, y_noise], axis=0)

    # Validation set: 2,500 MNIST test + synthetic dash/noise/fonts
    x_te_m = np.array([center_crop_28(im) for im in te_imgs[:2500]], dtype=np.float32)[:, None, :, :]
    y_te_m = te_lbls[:2500].astype(np.int64)
    x_te_d, y_te_d = generate_dot_dash_samples(300, rng)
    x_te_n, y_te_n = generate_noise_samples(300, rng)
    x_val = np.concatenate([x_te_m, x_te_d[:, None], x_te_n[:, None]], axis=0)
    y_val = np.concatenate([y_te_m, y_te_d, y_te_n], axis=0)

    print(f"Train samples: {len(x_train)}, Val samples: {len(x_val)}")

    # Initialize weights (He init)
    params = {
        "c1_w": (rng.standard_normal((12, 1, 3, 3)) * np.sqrt(2.0 / 9)).astype(np.float32),
        "c1_b": np.zeros(12, dtype=np.float32),
        "c2_w": (rng.standard_normal((24, 12, 3, 3)) * np.sqrt(2.0 / (12 * 9))).astype(np.float32),
        "c2_b": np.zeros(24, dtype=np.float32),
        "fc1_w": (rng.standard_normal((1176, 96)) * np.sqrt(2.0 / 1176)).astype(np.float32),
        "fc1_b": np.zeros(96, dtype=np.float32),
        "fc2_w": (rng.standard_normal((96, 12)) * np.sqrt(2.0 / 96)).astype(np.float32),
        "fc2_b": np.zeros(12, dtype=np.float32),
    }

    m_adam = {k: np.zeros_like(v) for k, v in params.items()}
    v_adam = {k: np.zeros_like(v) for k, v in params.items()}
    lr = 1.5e-3
    batch_size = 128
    epochs = 6
    step = 0

    def forward_logits(xb):
        c1, c1_cache = conv_forward(xb, params["c1_w"], params["c1_b"])
        r1 = np.maximum(0, c1)
        p1, p1_cache = maxpool2_forward(r1)

        c2, c2_cache = conv_forward(p1, params["c2_w"], params["c2_b"])
        r2 = np.maximum(0, c2)
        p2, p2_cache = maxpool2_forward(r2)

        flat = p2.reshape(len(xb), -1)
        fc1 = flat @ params["fc1_w"] + params["fc1_b"]
        r3 = np.maximum(0, fc1)
        logits = r3 @ params["fc2_w"] + params["fc2_b"]
        return logits, (c1, c1_cache, p1_cache, c2, c2_cache, p2_cache, flat, fc1, r3)

    for epoch in range(1, epochs + 1):
        perm = rng.permutation(len(x_train))
        total_loss = 0.0
        for start in range(0, len(x_train), batch_size):
            b_idx = perm[start : start + batch_size]
            xb = x_train[b_idx]
            yb = y_train[b_idx]

            logits, cache = forward_logits(xb)
            c1, c1_cache, p1_cache, c2, c2_cache, p2_cache, flat, fc1, r3 = cache

            # Softmax cross-entropy
            shifted = logits - logits.max(axis=1, keepdims=True)
            exp_s = np.exp(shifted)
            probs = exp_s / exp_s.sum(axis=1, keepdims=True)
            loss = -np.log(probs[np.arange(len(yb)), yb] + 1e-8).mean()
            total_loss += loss * len(yb)

            dlogits = probs
            dlogits[np.arange(len(yb)), yb] -= 1.0
            dlogits /= len(yb)

            grads = {}
            grads["fc2_w"] = r3.T @ dlogits
            grads["fc2_b"] = dlogits.sum(axis=0)
            dr3 = dlogits @ params["fc2_w"].T
            dfc1 = dr3 * (fc1 > 0)

            grads["fc1_w"] = flat.T @ dfc1
            grads["fc1_b"] = dfc1.sum(axis=0)
            dflat = dfc1 @ params["fc1_w"].T
            dp2 = dflat.reshape(len(xb), 24, 7, 7)

            dr2 = maxpool2_backward(dp2, p2_cache)
            dc2 = dr2 * (c2 > 0)
            dp1, grads["c2_w"], grads["c2_b"] = conv_backward(dc2, c2_cache)

            dr1 = maxpool2_backward(dp1, p1_cache)
            dc1 = dr1 * (c1 > 0)
            _, grads["c1_w"], grads["c1_b"] = conv_backward(dc1, c1_cache, compute_dx=False)

            step += 1
            for k in params:
                g = grads[k]
                m_adam[k] = 0.9 * m_adam[k] + 0.1 * g
                v_adam[k] = 0.999 * v_adam[k] + 0.001 * (g * g)
                m_hat = m_adam[k] / (1.0 - 0.9 ** step)
                v_hat = v_adam[k] / (1.0 - 0.999 ** step)
                params[k] -= lr * m_hat / (np.sqrt(v_hat) + 1e-8)

        # Eval validation
        val_preds = []
        for s in range(0, len(x_val), 256):
            lg, _ = forward_logits(x_val[s : s + 256])
            val_preds.append(lg.argmax(axis=1))
        val_preds = np.concatenate(val_preds)
        val_acc = (val_preds == y_val).mean()
        print(
            f"Epoch {epoch}/{epochs} | loss={total_loss/len(x_train):.4f} | val_acc={val_acc*100:.2f}% | elapsed={time.time()-t0:.1f}s"
        )

    export_cnn_to_onnx(params, OUT_ONNX)
    size_kb = os.path.getsize(OUT_ONNX) / 1024.0
    print(f"Exported ONNX model to {OUT_ONNX} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    train()
