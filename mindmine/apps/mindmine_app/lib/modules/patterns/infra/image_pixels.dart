import 'dart:async';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/painting.dart';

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
