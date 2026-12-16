import 'dart:ui';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/block_look.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/block_color.dart';
import 'package:mindmine/modules/patterns/domain/usecases/cell_cube.dart';

const _white = Color(0xFFFFFFFF);
const _litTop = 1.0;
const _litBottom = 0.5;
const _litSide = 0.8;
const _litEnd = 0.6;

typedef SolidBlock = ({
  CellPosition position,
  BlockLook? look,
  Color color,
  bool isSeeThrough,
});

typedef MeshFace = ({
  IList<LookPoint> corners,
  IList<TexturePoint> texturePoints,
  String texture,
  Color color,
});

// ignore: mindmine_lints/avoid_comments, a workaround
// The light of the game on a face: full on the top, half under, less on the
// sides that look right or left than on the ones that look forward or back.
double faceLight(IList<LookPoint> corners) {
  final first = corners.getOrNull(0);
  final second = corners.getOrNull(1);
  final last = corners.getOrNull(3);
  if (first == null || second == null || last == null) return _litTop;
  final across = (
    right: second.right - first.right,
    up: second.up - first.up,
    forward: second.forward - first.forward,
  );
  final down = (
    right: last.right - first.right,
    up: last.up - first.up,
    forward: last.forward - first.forward,
  );
  final normal = (
    right: across.up * down.forward - across.forward * down.up,
    up: across.forward * down.right - across.right * down.forward,
    forward: across.right * down.up - across.up * down.right,
  );
  final (right, up, forward) = (
    normal.right.abs(),
    normal.up.abs(),
    normal.forward.abs(),
  );

  return switch ((up >= right && up >= forward, normal.up > 0)) {
    (true, true) => _litTop,
    (true, false) => _litBottom,
    _ => right > forward ? _litEnd : _litSide,
  };
}

bool _isHidden(
  LookFace face,
  CellPosition position,
  ISet<CellPosition> fullCells,
) => switch (face.hiddenBy) {
  final side? => fullCells.contains(neighbourOf(position, side)),
  null => false,
};

MeshFace _placed(LookFace face, SolidBlock block) => (
  corners: face.corners
      .map(
        (corner) => (
          right: corner.right + block.position.right,
          up: corner.up + block.position.up,
          forward: corner.forward + block.position.forward,
        ),
      )
      .toIList(),
  texturePoints: face.texturePoints,
  texture: face.texture,
  color: shaded(switch (face.tint) {
    final tint? => Color(tint),
    null => block.look == null ? block.color : _white,
  }, faceLight(face.corners)).withValues(alpha: block.color.a),
);

// ignore: mindmine_lints/avoid_comments, a workaround
// The faces of the blocks in the space of the structure. A block with no
// look is a cube of its colour. A face against a full block is not seen.
IList<MeshFace> solidMesh(IList<SolidBlock> blocks) {
  final fullCells = blocks
      .where((block) => !block.isSeeThrough && (block.look ?? cubeLook).isFull)
      .map((block) => block.position)
      .toISet();

  return blocks
      .expand(
        (block) => (block.look ?? cubeLook).faces
            .where((face) => !_isHidden(face, block.position, fullCells))
            .map((face) => _placed(face, block)),
      )
      .toIList();
}
