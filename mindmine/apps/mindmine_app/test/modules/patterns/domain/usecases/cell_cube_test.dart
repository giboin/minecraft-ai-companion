import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/block_look.dart';
import 'package:mindmine/modules/patterns/domain/usecases/cell_cube.dart';

void main() {
  group('neighbourOf', () {
    const position = (right: 2, up: -1, forward: 5);
    const neighbours = {
      LookSide.up: (right: 2, up: 0, forward: 5),
      LookSide.down: (right: 2, up: -2, forward: 5),
      LookSide.left: (right: 1, up: -1, forward: 5),
      LookSide.right: (right: 3, up: -1, forward: 5),
      LookSide.forward: (right: 2, up: -1, forward: 6),
      LookSide.back: (right: 2, up: -1, forward: 4),
    };

    for (final MapEntry(key: side, value: neighbour) in neighbours.entries) {
      test('gives the cell on the ${side.name} side', () {
        expect(neighbourOf(position, side), equals(neighbour));
      });
    }
  });

  test('cubeLook puts each face on the side that hides it', () {
    double coordinateOf(LookPoint corner, LookSide side) => switch (side) {
      .up || .down => corner.up,
      .left || .right => corner.right,
      .forward || .back => corner.forward,
    };

    expect(
      cubeLook.faces.map(
        (face) => switch (face.hiddenBy) {
          final side? => (
            side,
            face.corners
                .map((corner) => coordinateOf(corner, side))
                .toSet()
                .singleOrNull,
          ),
          null => null,
        },
      ),
      equals([
        (LookSide.up, 1),
        (LookSide.down, 0),
        (LookSide.back, 0),
        (LookSide.forward, 1),
        (LookSide.left, 0),
        (LookSide.right, 1),
      ]),
    );
  });
}
