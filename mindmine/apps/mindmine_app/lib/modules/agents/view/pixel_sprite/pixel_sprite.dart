import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/widgets.dart';

typedef PixelSpriteLayer = ({Color color, Path path});

class PixelSprite {
  PixelSprite({
    required IList<String> rows,
    required IMap<String, Color> palette,
  }) : width = rows.fold(
         0,
         (width, row) => row.length > width ? row.length : width,
       ),
       height = rows.length,
       layers = palette.entries
           .map<PixelSpriteLayer>(
             (entry) => (color: entry.value, path: _pathOf(rows, entry.key)),
           )
           .toIList();

  final int width;
  final int height;
  final IList<PixelSpriteLayer> layers;
}

Path _pathOf(IList<String> rows, String symbol) {
  final pixels = [
    for (final (rowIndex, row) in rows.indexed)
      for (final (columnIndex, rowSymbol) in row.characters.indexed)
        if (rowSymbol == symbol)
          Rect.fromLTWH(columnIndex.toDouble(), rowIndex.toDouble(), 1, 1),
  ];

  return pixels.fold(Path(), (path, pixel) => path..addRect(pixel));
}
