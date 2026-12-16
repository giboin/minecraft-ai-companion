import 'package:flutter/painting.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/usecases/block_color.dart';

void main() {
  group('fallbackColor', () {
    test('gives the same colour for the same name', () {
      expect(
        fallbackColor('stone').toARGB32(),
        equals(fallbackColor('stone').toARGB32()),
      );
    });

    test('gives different hues for different names', () {
      expect(
        HSLColor.fromColor(fallbackColor('stone')).hue,
        isNot(closeTo(HSLColor.fromColor(fallbackColor('dirt')).hue, 1)),
      );
    });

    test('gives an opaque muted colour', () {
      final hsl = HSLColor.fromColor(fallbackColor('oak_planks'));

      expect(hsl.alpha, equals(1));
      expect(hsl.saturation, closeTo(0.35, 0.01));
      expect(hsl.lightness, closeTo(0.55, 0.01));
    });

    test('gives a hue in the turn for an empty or a long name', () {
      expect(HSLColor.fromColor(fallbackColor('')).hue, closeTo(0, 0.5));
      expect(
        HSLColor.fromColor(fallbackColor('a' * 500)).hue,
        inInclusiveRange(0, 360),
      );
    });
  });

  group('shaded', () {
    const color = Color(0xFF804020);

    test('keeps the colour at an amount of one', () {
      expect(shaded(color, 1).toARGB32(), equals(0xFF804020));
    });

    test('darkens the colour toward black under one', () {
      expect(shaded(color, 0.5).toARGB32(), equals(0xFF402010));
      expect(shaded(color, 0).toARGB32(), equals(0xFF000000));
    });

    test('lightens the colour toward white over one', () {
      expect(
        shaded(const Color(0xFF01FF7F), 1.5).toARGB32(),
        equals(0xFF80FFBF),
      );
      expect(shaded(color, 2).toARGB32(), equals(0xFFFFFFFF));
    });

    test('stays black under zero and white over two', () {
      expect(shaded(color, -1).toARGB32(), equals(0xFF000000));
      expect(shaded(color, 3).toARGB32(), equals(0xFFFFFFFF));
    });
  });
}
