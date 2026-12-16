import 'dart:ui';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/block_look.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/cell_cube.dart';
import 'package:mindmine/modules/patterns/domain/usecases/solid_mesh.dart';

const _red = Color(0xFFFF0000);

SolidBlock _block(
  CellPosition position, {
  BlockLook? look,
  Color color = _red,
  bool isSeeThrough = false,
}) =>
    (position: position, look: look, color: color, isSeeThrough: isSeeThrough);

IList<LookPoint> _cornersOf(LookSide side) =>
    cubeLook.faces
        .where((face) => face.hiddenBy == side)
        .map((face) => face.corners)
        .firstOrNull ??
    const IList.empty();

final _slab = BlockLook(
  faces: cubeLook.faces
      .where((face) => face.hiddenBy == .up)
      .map(
        (face) => LookFace(
          corners: face.corners,
          texturePoints: face.texturePoints,
          texture: 'oak_planks',
          tint: 0xFF00FF00,
          hiddenBy: null,
        ),
      )
      .toIList(),
  isFull: false,
);

void main() {
  group('faceLight', () {
    test('lights the top fully and the bottom by half', () {
      expect(faceLight(_cornersOf(.up)), equals(1));
      expect(faceLight(_cornersOf(.down)), equals(0.5));
    });

    test('lights the sides that look forward or back more', () {
      expect(faceLight(_cornersOf(.forward)), equals(0.8));
      expect(faceLight(_cornersOf(.back)), equals(0.8));
      expect(faceLight(_cornersOf(.left)), equals(0.6));
      expect(faceLight(_cornersOf(.right)), equals(0.6));
    });

    test('lights fully a face with fewer than four corners', () {
      expect(faceLight(const IList.empty()), equals(1));
      expect(faceLight(_cornersOf(.left).take(3).toIList()), equals(1));
    });
  });

  group('solidMesh', () {
    test('gives the six faces of a block with no look, at its place', () {
      final mesh = solidMesh([_block((right: 2, up: 3, forward: 4))].lock);

      expect(mesh, hasLength(6));
      expect(
        mesh.firstOrNull?.corners,
        equals([
          (right: 2, up: 4, forward: 5),
          (right: 3, up: 4, forward: 5),
          (right: 3, up: 4, forward: 4),
          (right: 2, up: 4, forward: 4),
        ]),
      );
    });

    test('shades the colour of a block with no look by the light', () {
      final mesh = solidMesh([_block((right: 0, up: 0, forward: 0))].lock);

      expect(
        mesh.map((face) => face.color.toARGB32()).take(2),
        equals([0xFFFF0000, 0xFF800000]),
      );
    });

    test('keeps the see-through of the colour on each face', () {
      final mesh = solidMesh(
        [_block((right: 0, up: 0, forward: 0), color: const Color(0x80FF0000))]
            .lock,
      );

      expect(
        mesh.map((face) => face.color.a).toSet(),
        equals({const Color(0x80FF0000).a}),
      );
    });

    test('hides the faces between two full blocks', () {
      final mesh = solidMesh(
        [
          _block((right: 0, up: 0, forward: 0)),
          _block((right: 1, up: 0, forward: 0)),
        ].lock,
      );

      expect(mesh, hasLength(10));
    });

    test('shows the faces against a see-through block', () {
      final mesh = solidMesh(
        [
          _block((right: 0, up: 0, forward: 0)),
          _block((right: 1, up: 0, forward: 0), isSeeThrough: true),
        ].lock,
      );

      expect(mesh, hasLength(11));
    });

    test('shows the faces against a block that is not full', () {
      final mesh = solidMesh(
        [
          _block((right: 0, up: 0, forward: 0)),
          _block((right: 0, up: 1, forward: 0), look: _slab),
        ].lock,
      );

      expect(mesh, hasLength(7));
    });

    test('paints a look with its tint and texture', () {
      final mesh = solidMesh(
        [_block((right: 0, up: 0, forward: 0), look: _slab)].lock,
      );

      expect(mesh.map((face) => face.texture), equals(['oak_planks']));
      expect(mesh.map((face) => face.color.toARGB32()), equals([0xFF00FF00]));
    });

    test('paints a look with no tint in white', () {
      final look = BlockLook(
        faces: _slab.faces
            .map(
              (face) => LookFace(
                corners: face.corners,
                texturePoints: face.texturePoints,
                texture: face.texture,
                tint: null,
                hiddenBy: null,
              ),
            )
            .toIList(),
        isFull: false,
      );

      expect(
        solidMesh([_block((right: 0, up: 0, forward: 0), look: look)].lock)
            .map((face) => face.color.toARGB32()),
        equals([0xFFFFFFFF]),
      );
    });

    test('gives no face without a block', () {
      expect(solidMesh(const IList.empty()), isEmpty);
    });
  });
}
