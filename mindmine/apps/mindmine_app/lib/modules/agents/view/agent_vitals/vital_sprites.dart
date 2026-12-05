import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/widgets.dart';
import 'package:mindmine/modules/agents/domain/models/vital_icon_fill.dart';
import 'package:mindmine/modules/agents/view/pixel_sprite/pixel_sprite.dart';

const _transparentSymbol = '.';
const _outlineSymbol = 'K';
const _emptySymbol = 'E';
const _middleColumn = 4;

const _outline = Color(0xFF000000);
const _drained = Color(0xFF3B3050);

final _heartRows = [
  '.KKK.KKK.',
  'KRRRKRRRK',
  'KRHRRRRRK',
  'KRRRRRRRK',
  'KRRRRRRDK',
  '.KRRRRDK.',
  '..KRRDK..',
  '...KDK...',
  '....K....',
].lock;

final _heartPalette = {
  _outlineSymbol: _outline,
  _emptySymbol: _drained,
  'R': const Color(0xFFFF1A1A),
  'H': const Color(0xFFFFD0D0),
  'D': const Color(0xFFBF0D0D),
}.lock;

final _foodRows = [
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

final _foodPalette = {
  _outlineSymbol: _outline,
  _emptySymbol: _drained,
  'M': const Color(0xFFB4682C),
  'L': const Color(0xFFE3A05A),
  'D': const Color(0xFF8A4A1C),
  'B': const Color(0xFFF1E7CC),
}.lock;

final heartSprites = VitalSprites(
  rows: _heartRows,
  palette: _heartPalette,
  isFilledInHalf: (columnIndex) => columnIndex <= _middleColumn,
);

final foodSprites = VitalSprites(
  rows: _foodRows,
  palette: _foodPalette,
  isFilledInHalf: (columnIndex) => columnIndex >= _middleColumn,
);

class VitalSprites {
  VitalSprites({
    required IList<String> rows,
    required IMap<String, Color> palette,
    required bool Function(int columnIndex) isFilledInHalf,
  }) : _full = PixelSprite(rows: rows, palette: palette),
       _half = PixelSprite(
         rows: _drain(rows, isFilled: isFilledInHalf),
         palette: palette,
       ),
       _empty = PixelSprite(
         rows: _drain(rows, isFilled: (_) => false),
         palette: palette,
       );

  final PixelSprite _full;
  final PixelSprite _half;
  final PixelSprite _empty;

  PixelSprite of(VitalIconFill fill) => switch (fill) {
    .full => _full,
    .half => _half,
    .empty => _empty,
  };
}

IList<String> _drain(
  IList<String> rows, {
  required bool Function(int columnIndex) isFilled,
}) => rows
    .map(
      (row) => row.characters.indexed
          .map(
            (pixel) => switch (pixel) {
              (_, _transparentSymbol || _outlineSymbol) => pixel.$2,
              (final columnIndex, _) when isFilled(columnIndex) => pixel.$2,
              _ => _emptySymbol,
            },
          )
          .join(),
    )
    .toIList();
