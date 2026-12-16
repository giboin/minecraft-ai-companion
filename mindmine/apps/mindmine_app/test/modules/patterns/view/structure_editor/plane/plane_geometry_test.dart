import 'dart:ui';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/parameter_reach.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/plane/plane_cell.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/plane/plane_geometry.dart';

const _bounds = (leftmost: 0, rightmost: 3, lowRow: 0, highRow: 1);

StructureCell _cell(int right, int forward) => StructureCell(
  position: (right: right, up: 0, forward: forward),
  block: 'fence',
  facing: null,
  state: const IMap.empty(),
  box: 0,
);

// ignore: mindmine_lints/avoid_comments, a workaround
// One box of four by two on the ground.
final _layout = StructureLayout(
  cells: [
    for (var right = 0; right < 4; right++)
      for (var forward = 0; forward < 2; forward++) _cell(right, forward),
  ].lock,
  marks: const IMapConst({'gate': (right: 2, up: 0, forward: 0)}),
  args: const IMap.empty(),
  base: 0,
  problems: const IList.empty(),
);

StructureReach _reach(IList<CornerAxis> sides) => (
  boxes: [(box: 0, corners: sides, isBlockChosen: false)].lock,
  marks: const IListConst(['gate']),
);

void main() {
  const size = planeCellSize;
  const area = Rect.fromLTRB(0, 0, size * 4, size * 2);

  test('a far corner on the right moves the right edge, seen from above', () {
    final reach = planeReach(
      _layout,
      _reach(const IListConst([(corner: 'to', axis: 0)])),
      .top,
      0,
      _bounds,
    );

    expect(reach.areas.firstOrNull, equals(area));
    expect(reach.edges, equals([(area.topRight, area.bottomRight)]));
  });

  test('a near corner far away moves the bottom edge, seen from above', () {
    final reach = planeReach(
      _layout,
      _reach(const IListConst([(corner: 'from', axis: 2)])),
      .top,
      0,
      _bounds,
    );

    expect(reach.edges, equals([(area.bottomLeft, area.bottomRight)]));
  });

  test('a corner on the depth of the plane moves no edge', () {
    final reach = planeReach(
      _layout,
      _reach(const IListConst([(corner: 'to', axis: 1)])),
      .top,
      0,
      _bounds,
    );

    expect(reach.edges, isEmpty);
  });

  test('a mark that follows the parameter is lit on its cell', () {
    final reach = planeReach(
      _layout,
      _reach(const IListConst([])),
      .top,
      0,
      _bounds,
    );

    expect(
      reach.areas.lastOrNull,
      equals(const Rect.fromLTWH(size * 2, size, size, size)),
    );
  });

  test('a level that the box does not cut shows nothing', () {
    final reach = planeReach(
      _layout,
      _reach(const IListConst([(corner: 'to', axis: 0)])),
      .top,
      3,
      _bounds,
    );

    expect(reach.areas, isEmpty);
    expect(reach.edges, isEmpty);
  });
}
