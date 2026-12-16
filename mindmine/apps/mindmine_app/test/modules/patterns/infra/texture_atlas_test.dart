import 'dart:ui' as ui;

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/painting.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/infra/texture_atlas.dart';

Future<ui.Image> _imageOf(int width, int height) {
  final recorder = ui.PictureRecorder();
  Canvas(recorder).drawRect(
    Rect.fromLTWH(0, 0, width.toDouble(), height.toDouble()),
    Paint()..color = const Color(0xFF00FF00),
  );

  return recorder.endRecording().toImage(width, height);
}

void main() {
  group('buildAtlas', () {
    test('puts the white tile first, then a tile for each texture', () async {
      final image = await _imageOf(16, 32);
      addTearDown(image.dispose);

      final atlas = await buildAtlas(
        IMap({'stone': image, 'dirt': null, 'water': image}),
      );
      addTearDown(atlas.image.dispose);

      expect(
        atlas.tiles,
        equals(
          IMap(const {
            blankTexture: Rect.fromLTWH(0, 0, 16, 16),
            'stone': Rect.fromLTWH(16, 0, 16, 16),
            'dirt': Rect.fromLTWH(0, 16, 16, 16),
            'water': Rect.fromLTWH(16, 16, 16, 16),
          }),
        ),
      );
      expect((atlas.image.width, atlas.image.height), equals((32, 32)));
    });

    test('makes the grid as square as the textures allow', () async {
      final atlas = await buildAtlas(
        IMap({
          for (final name in ['a', 'b', 'c', 'd']) name: null,
        }),
      );
      addTearDown(atlas.image.dispose);

      expect((atlas.image.width, atlas.image.height), equals((48, 32)));
      expect(atlas.tiles['d'], equals(const Rect.fromLTWH(16, 16, 16, 16)));
    });

    test('makes one white tile without a texture', () async {
      final atlas = await buildAtlas(const IMap.empty());
      addTearDown(atlas.image.dispose);

      expect(
        atlas.tiles,
        equals(IMap(const {blankTexture: Rect.fromLTWH(0, 0, 16, 16)})),
      );
      expect((atlas.image.width, atlas.image.height), equals((16, 16)));
    });
  });

  group('tileOf', () {
    test('gives the tile of the texture, else the white tile', () async {
      final atlas = await buildAtlas(IMap(const {'stone': null}));
      addTearDown(atlas.image.dispose);

      expect(atlas.tileOf('stone'), equals(const Rect.fromLTWH(16, 0, 16, 16)));
      expect(atlas.tileOf('lava'), equals(const Rect.fromLTWH(0, 0, 16, 16)));
    });

    test('gives an empty tile without the white tile', () async {
      final image = await _imageOf(1, 1);
      addTearDown(image.dispose);

      expect(
        TextureAtlas(image: image, tiles: const IMap.empty()).tileOf('stone'),
        equals(Rect.zero),
      );
    });
  });
}
