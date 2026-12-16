import 'package:flutter/painting.dart';

const _hueTurn = 360.0;
const _fallbackSaturation = 0.35;
const _fallbackLightness = 0.55;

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
