import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/widgets.dart';
import 'package:mindmine/shared/view/pixel_sprite/pixel_sprite.dart';

final foodRows = [
  '.KKK.....',
  'KMMMKK...',
  'KMLMMMK..',
  'KMMMMMK..',
  'KDMMMMK..',
  '.KDDMMKK.',
  '..KKKKBBK',
  '.....KBBK',
  '......KK.',
].lock;

final foodPalette = {
  'K': const Color(0xFF000000),
  'E': const Color(0xFF3B3050),
  'M': const Color(0xFFB4682C),
  'L': const Color(0xFFE3A05A),
  'D': const Color(0xFF8A4A1C),
  'B': const Color(0xFFF1E7CC),
}.lock;

final foodSprite = PixelSprite(rows: foodRows, palette: foodPalette);
