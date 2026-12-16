import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/block_look.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/infra/texture_atlas.dart';

const _full = 16.0;

final _cubeTexture = <TexturePoint>[
  (across: 0, down: 0),
  (across: _full, down: 0),
  (across: _full, down: _full),
  (across: 0, down: _full),
].lock;

LookFace _cubeFace(LookSide side, List<LookPoint> corners) => LookFace(
  corners: corners.lock,
  texturePoints: _cubeTexture,
  texture: blankTexture,
  tint: null,
  hiddenBy: side,
);

// ignore: mindmine_lints/avoid_comments, a workaround
// The six faces of a cell, each from its top left corner seen from outside,
// in the order of the faces that the server sends.
final cubeLook = BlockLook(
  faces: [
    _cubeFace(.up, [
      (right: 0, up: 1, forward: 1),
      (right: 1, up: 1, forward: 1),
      (right: 1, up: 1, forward: 0),
      (right: 0, up: 1, forward: 0),
    ]),
    _cubeFace(.down, [
      (right: 0, up: 0, forward: 0),
      (right: 1, up: 0, forward: 0),
      (right: 1, up: 0, forward: 1),
      (right: 0, up: 0, forward: 1),
    ]),
    _cubeFace(.back, [
      (right: 0, up: 1, forward: 0),
      (right: 1, up: 1, forward: 0),
      (right: 1, up: 0, forward: 0),
      (right: 0, up: 0, forward: 0),
    ]),
    _cubeFace(.forward, [
      (right: 1, up: 1, forward: 1),
      (right: 0, up: 1, forward: 1),
      (right: 0, up: 0, forward: 1),
      (right: 1, up: 0, forward: 1),
    ]),
    _cubeFace(.left, [
      (right: 0, up: 1, forward: 1),
      (right: 0, up: 1, forward: 0),
      (right: 0, up: 0, forward: 0),
      (right: 0, up: 0, forward: 1),
    ]),
    _cubeFace(.right, [
      (right: 1, up: 1, forward: 0),
      (right: 1, up: 1, forward: 1),
      (right: 1, up: 0, forward: 1),
      (right: 1, up: 0, forward: 0),
    ]),
  ].lock,
  isFull: true,
);

CellPosition neighbourOf(CellPosition position, LookSide side) =>
    switch (side) {
      .up => (
        right: position.right,
        up: position.up + 1,
        forward: position.forward,
      ),
      .down => (
        right: position.right,
        up: position.up - 1,
        forward: position.forward,
      ),
      .left => (
        right: position.right - 1,
        up: position.up,
        forward: position.forward,
      ),
      .right => (
        right: position.right + 1,
        up: position.up,
        forward: position.forward,
      ),
      .forward => (
        right: position.right,
        up: position.up,
        forward: position.forward + 1,
      ),
      .back => (
        right: position.right,
        up: position.up,
        forward: position.forward - 1,
      ),
    };
