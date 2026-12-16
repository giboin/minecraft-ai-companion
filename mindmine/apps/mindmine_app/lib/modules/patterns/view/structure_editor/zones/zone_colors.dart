import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';

const _zoneColors = IListConst([
  Color(0xFF5A8CFF),
  Color(0xFFF5C26B),
  Color(0xFFFF78CD),
  Color(0xFF7BE08F),
  Color(0xFF4FD1C5),
  Color(0xFFFF9C8F),
  Color(0xFFB49CFF),
  Color(0xFFC6E36B),
]);

const _layersColor = Color(0xFF8A8A92);

// ignore: mindmine_lints/avoid_comments, a workaround
// Each zone has one colour in the list, the grid and the 3D view. The cells
// of the layers share a grey.
Color zoneColor(int? box) => switch (box) {
  null => _layersColor,
  final index =>
    _zoneColors.getOrNull(index % _zoneColors.length) ?? _layersColor,
};
