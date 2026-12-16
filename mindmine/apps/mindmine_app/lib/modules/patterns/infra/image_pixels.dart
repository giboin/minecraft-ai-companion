import 'dart:async';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/painting.dart';

const _channels = 4;
const _alphaAt = 3;
const _seen = 128;

// ignore: mindmine_lints/avoid_comments, a workaround
// The first frame of an image, owned by the caller: an ImageProvider only
// gives a stream of frames, so the first one is cloned and the stream left.
Future<ui.Image> firstFrame(ImageProvider provider) {
  final completer = Completer<ui.Image>();
  final stream = provider.resolve(.empty);
  late final ImageStreamListener listener;
  listener = ImageStreamListener(
    (info, _) {
      completer.complete(info.image.clone());
      info.dispose();
      stream.removeListener(listener);
    },
    onError: (error, stackTrace) {
      completer.completeError(error, stackTrace);
      stream.removeListener(listener);
    },
  );
  stream.addListener(listener);

  return completer.future;
}

Future<ByteData?> imagePixels(ImageProvider provider) async {
  final image = await firstFrame(provider);
  try {
    return await image.toByteData();
  } finally {
    image.dispose();
  }
}

typedef _Sum = ({int red, int green, int blue, int count});

// ignore: mindmine_lints/avoid_comments, a workaround
// The colour a block shows from afar: the mean of the pixels of its icon
// that are not see-through. Null when the icon has none.
Color? meanColor(ByteData rgba) {
  final total = List.generate(rgba.lengthInBytes ~/ _channels, (pixel) => pixel)
      .map((pixel) => pixel * _channels)
      .where((offset) => rgba.getUint8(offset + _alphaAt) >= _seen)
      .fold<_Sum>(
        (red: 0, green: 0, blue: 0, count: 0),
        (sum, offset) => (
          red: sum.red + rgba.getUint8(offset),
          green: sum.green + rgba.getUint8(offset + 1),
          blue: sum.blue + rgba.getUint8(offset + 2),
          count: sum.count + 1,
        ),
      );

  return total.count == 0
      ? null
      : Color.fromARGB(
          0xFF,
          total.red ~/ total.count,
          total.green ~/ total.count,
          total.blue ~/ total.count,
        );
}
