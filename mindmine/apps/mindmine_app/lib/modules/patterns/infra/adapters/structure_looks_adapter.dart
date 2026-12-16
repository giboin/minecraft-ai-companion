import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/block_look.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';

const _tintMark = '#';
const _hexRadix = 16;
const _opaque = 0xFF000000;

Map<String, Object?> structureCellJson(StructureCell cell) => {
  'x': cell.position.right,
  'y': cell.position.up,
  'z': cell.position.forward,
  'block': cell.block,
  'facing': cell.facing,
  'state': cell.state.unlock,
};

StructureLooks? adaptStructureLooks(Object? response) => switch (response) {
  {
    'success': true,
    'looks': final Map<String, Object?> looks,
    'cells': final List<Object?> cells,
  } =>
    StructureLooks(
      looks: {
        for (final MapEntry(:key, :value) in looks.entries)
          key: ?_adaptLook(value),
      }.lock,
      cellLooks: cells.map((key) => key is String ? key : null).toIList(),
    ),
  _ => null,
};

BlockLook? _adaptLook(Object? json) => switch (json) {
  {'faces': final List<Object?> faces, 'full': final bool isFull} => BlockLook(
    faces: faces.map(_adaptFace).nonNulls.toIList(),
    isFull: isFull,
  ),
  _ => null,
};

LookFace? _adaptFace(Object? json) => switch (json) {
  {
    'corners': final List<Object?> corners,
    'uv': final List<Object?> texturePoints,
    'texture': final String texture,
  } =>
    LookFace(
      corners: corners.map(_adaptPoint).nonNulls.toIList(),
      texturePoints: texturePoints.map(_adaptTexturePoint).nonNulls.toIList(),
      texture: texture,
      tint: switch (json['tint']) {
        final String hex when hex.startsWith(_tintMark) => switch (int.tryParse(
          hex.substring(_tintMark.length),
          radix: _hexRadix,
        )) {
          final rgb? => _opaque | rgb,
          null => null,
        },
        _ => null,
      },
      hiddenBy: LookSide.values.asNameMap()[json['hiddenBy']],
    ),
  _ => null,
};

LookPoint? _adaptPoint(Object? json) => switch (json) {
  [final num right, final num up, final num forward] => (
    right: right.toDouble(),
    up: up.toDouble(),
    forward: forward.toDouble(),
  ),
  _ => null,
};

TexturePoint? _adaptTexturePoint(Object? json) => switch (json) {
  [final num across, final num down] => (
    across: across.toDouble(),
    down: down.toDouble(),
  ),
  _ => null,
};
