import 'dart:math';
import 'dart:ui' as ui;

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/painting.dart';

const atlasTile = 16.0;
const blankTexture = '';

class TextureAtlas {
  const TextureAtlas({required this.image, required this.tiles});

  final ui.Image image;
  final IMap<String, Rect> tiles;

  Rect tileOf(String texture) => tiles[texture] ?? tiles[blankTexture] ?? .zero;
}

// ignore: mindmine_lints/avoid_comments, a workaround
// All the textures of a structure in one image, so that one draw call with
// one shader paints every face in the order of depth. Each texture gives its
// first square (a texture that moves is a strip of squares); a white tile
// carries the faces painted with a colour only.
Future<TextureAtlas> buildAtlas(IMap<String, ui.Image?> textures) async {
  final names = [blankTexture, ...textures.keys];
  final columns = sqrt(names.length).ceil();
  final rows = (names.length / columns).ceil();
  final tiles = {
    for (final (index, name) in names.indexed)
      name: Rect.fromLTWH(
        (index % columns) * atlasTile,
        (index ~/ columns) * atlasTile,
        atlasTile,
        atlasTile,
      ),
  }.lock;
  final recorder = ui.PictureRecorder();
  final canvas = Canvas(recorder)
    ..drawRect(
      tiles[blankTexture] ?? .zero,
      Paint()..color = const Color(0xFFFFFFFF),
    );
  _drawTiles(canvas, textures, tiles);
  final picture = recorder.endRecording();

  final image = await picture.toImage(
    (columns * atlasTile).ceil(),
    (rows * atlasTile).ceil(),
  );
  picture.dispose();

  return TextureAtlas(image: image, tiles: tiles);
}

void _drawTiles(
  Canvas canvas,
  IMap<String, ui.Image?> textures,
  IMap<String, Rect> tiles,
) {
  for (final MapEntry(key: texture, value: image) in textures.entries) {
    final tile = tiles[texture];
    if (image != null && tile != null) {
      final side = min(image.width, image.height).toDouble();
      canvas.drawImageRect(
        image,
        Rect.fromLTWH(0, 0, side, side),
        tile,
        Paint()..filterQuality = .none,
      );
    }
  }
}
