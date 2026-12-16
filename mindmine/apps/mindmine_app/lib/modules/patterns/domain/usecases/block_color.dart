import 'dart:typed_data';

import 'package:flutter/painting.dart';

const _channels = 4;
const _alphaAt = 3;
const _seen = 128;
const _hueTurn = 360.0;
const _fallbackSaturation = 0.35;
const _fallbackLightness = 0.55;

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

// ignore: mindmine_lints/avoid_comments, a workaround
// A colour for a block whose icon did not load: the same name always gives
// the same muted hue.
Color fallbackColor(String block) => HSLColor.fromAHSL(
  1,
  block.codeUnits.fold<int>(0, (hash, unit) => (hash * 31 + unit) & 0xFFFF) %
      _hueTurn,
  _fallbackSaturation,
  _fallbackLightness,
).toColor();

// ignore: mindmine_lints/avoid_comments, a workaround
// A face turned away from the light: the top is lit, the left is darkest.
Color shaded(Color color, double amount) => amount >= 1
    ? (Color.lerp(color, const Color(0xFFFFFFFF), amount - 1) ?? color)
    : (Color.lerp(const Color(0xFF000000), color, amount) ?? color);
