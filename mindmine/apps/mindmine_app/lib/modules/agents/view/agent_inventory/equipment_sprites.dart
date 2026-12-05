import 'dart:ui';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/agents/view/pixel_sprite/pixel_sprite.dart';

final _ghostPalette = {'X': const Color(0x38FFFFFF)}.lock;

final helmetGhostSprite = PixelSprite(
  palette: _ghostPalette,
  rows: [
    '.........',
    '..XXXXX..',
    '.XXXXXXX.',
    '.XXXXXXX.',
    '.XXXXXXX.',
    '.XX...XX.',
    '.XX...XX.',
    '.........',
    '.........',
  ].lock,
);

final chestplateGhostSprite = PixelSprite(
  palette: _ghostPalette,
  rows: [
    '.XX...XX.',
    'XXXX.XXXX',
    'XXXXXXXXX',
    'XXXXXXXXX',
    '.XXXXXXX.',
    '.XXXXXXX.',
    '.XXXXXXX.',
    '.XXXXXXX.',
    '.........',
  ].lock,
);

final leggingsGhostSprite = PixelSprite(
  palette: _ghostPalette,
  rows: [
    '.XXXXXXX.',
    '.XXXXXXX.',
    '.XXXXXXX.',
    '.XXX.XXX.',
    '.XX...XX.',
    '.XX...XX.',
    '.XX...XX.',
    '.XX...XX.',
    '.........',
  ].lock,
);

final bootsGhostSprite = PixelSprite(
  palette: _ghostPalette,
  rows: [
    '.........',
    '.XX...XX.',
    '.XX...XX.',
    '.XX...XX.',
    '.XX...XX.',
    'XXX...XXX',
    'XXX...XXX',
    '.........',
    '.........',
  ].lock,
);

final shieldGhostSprite = PixelSprite(
  palette: _ghostPalette,
  rows: [
    '.XXXXXXX.',
    '.XXXXXXX.',
    '.XXXXXXX.',
    '.XXXXXXX.',
    '.XXXXXXX.',
    '.XXXXXXX.',
    '..XXXXX..',
    '...XXX...',
    '....X....',
  ].lock,
);
