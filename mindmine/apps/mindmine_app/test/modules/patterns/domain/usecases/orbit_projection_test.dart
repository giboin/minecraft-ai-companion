import 'dart:math';
import 'dart:ui';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/orbit_projection.dart';

const _tolerance = 1e-9;
const _origin = Offset(100, 50);

OrbitFrame _frameOf(Orbit orbit) => (
  centre: (right: 0, up: 0, forward: 0),
  scale: 10,
  origin: _origin,
  orbit: orbit,
);

Matcher _near(Offset offset) => isA<Offset>()
    .having((near) => near.dx, 'dx', closeTo(offset.dx, _tolerance))
    .having((near) => near.dy, 'dy', closeTo(offset.dy, _tolerance));

void main() {
  group('draggedOrbit', () {
    test('turns and tilts by the drag', () {
      final orbit = draggedOrbit((yaw: 0, pitch: 0), const Offset(50, -20));

      expect(orbit.yaw, closeTo(0.5, _tolerance));
      expect(orbit.pitch, closeTo(-0.2, _tolerance));
    });

    test('stops the tilt at the top and at the bottom', () {
      expect(
        draggedOrbit((yaw: 0, pitch: 0), const Offset(0, 1000)).pitch,
        equals(pi / 2),
      );
      expect(
        draggedOrbit((yaw: 0, pitch: 0), const Offset(0, -1000)).pitch,
        equals(-pi / 2),
      );
    });

    test('does not stop the turn', () {
      expect(
        draggedOrbit((yaw: 0, pitch: 0), const Offset(-1000, 0)).yaw,
        closeTo(-10, _tolerance),
      );
    });
  });

  test('turnedOrbit turns by quarter turns and keeps the tilt', () {
    expect(
      turnedOrbit((yaw: 0, pitch: 0.3), 1),
      equals((yaw: pi / 2, pitch: 0.3)),
    );
    expect(
      turnedOrbit((yaw: 0, pitch: 0.3), -2),
      equals((yaw: -pi, pitch: 0.3)),
    );
    expect(turnedOrbit(restingOrbit, 0), equals(restingOrbit));
  });

  group('orbitFrame', () {
    test('centres the cells and fits their diagonal in the size', () {
      final frame = orbitFrame(
        positions: const [
          (right: -1, up: 0, forward: 0),
          (right: 0, up: 1, forward: 1),
        ],
        size: const Size(300, 200),
        orbit: restingOrbit,
        padding: 10,
        largestBlock: 100,
      );

      expect(frame?.centre, equals((right: 0, up: 1, forward: 1)));
      expect(frame?.scale, closeTo(180 / sqrt(12), _tolerance));
      expect(frame?.origin, equals(const Offset(150, 100)));
      expect(frame?.orbit, equals(restingOrbit));
    });

    test('does not make a block larger than the largest block', () {
      final frame = orbitFrame(
        positions: const [(right: 0, up: 0, forward: 0)],
        size: const Size(300, 200),
        orbit: restingOrbit,
        padding: 0,
        largestBlock: 24,
      );

      expect(frame?.centre, equals((right: 0.5, up: 0.5, forward: 0.5)));
      expect(frame?.scale, equals(24));
    });

    test('gives no frame without cells', () {
      expect(
        orbitFrame(
          positions: const IListConst<CellPosition>([]),
          size: const Size(300, 200),
          orbit: restingOrbit,
          padding: 0,
          largestBlock: 24,
        ),
        isNull,
      );
    });

    test('gives no frame when the padding fills the size', () {
      expect(
        orbitFrame(
          positions: const [(right: 0, up: 0, forward: 0)],
          size: const Size(300, 20),
          orbit: restingOrbit,
          padding: 10,
          largestBlock: 24,
        ),
        isNull,
      );
      expect(
        orbitFrame(
          positions: const [(right: 0, up: 0, forward: 0)],
          size: .zero,
          orbit: restingOrbit,
          padding: 0,
          largestBlock: 24,
        ),
        isNull,
      );
    });
  });

  group('projectPoint', () {
    test('puts the centre on the origin', () {
      final point = projectPoint((
        right: 0,
        up: 0,
        forward: 0,
      ), _frameOf(restingOrbit));

      expect(point.position, _near(_origin));
      expect(point.depth, closeTo(0, _tolerance));
    });

    test('seen from the front, right goes right and up goes up', () {
      final frame = _frameOf((yaw: 0, pitch: 0));

      expect(
        projectPoint((right: 1, up: 0, forward: 0), frame).position,
        _near(const Offset(110, 50)),
      );
      expect(
        projectPoint((right: 0, up: 1, forward: 0), frame).position,
        _near(const Offset(100, 40)),
      );
    });

    test('seen from the front, forward goes away from the camera', () {
      final point = projectPoint((
        right: 0,
        up: 0,
        forward: 1,
      ), _frameOf((yaw: 0, pitch: 0)));

      expect(point.position, _near(_origin));
      expect(point.depth, closeTo(1, _tolerance));
    });

    test('seen from above, up comes to the camera', () {
      final frame = _frameOf((yaw: 0, pitch: pi / 2));

      expect(
        projectPoint((right: 0, up: 1, forward: 0), frame).depth,
        closeTo(-1, _tolerance),
      );
      expect(
        projectPoint((right: 0, up: 0, forward: 1), frame).position,
        _near(const Offset(100, 40)),
      );
    });

    test('a quarter turn brings forward to the left', () {
      expect(
        projectPoint((
          right: 0,
          up: 0,
          forward: 1,
        ), _frameOf((yaw: pi / 2, pitch: 0))).position,
        _near(const Offset(90, 50)),
      );
    });
  });

  group('facesCamera', () {
    test('takes corners that go clockwise on the screen', () {
      expect(
        facesCamera(
          const IListConst([
            Offset.zero,
            Offset(1, 0),
            Offset(1, 1),
            Offset(0, 1),
          ]),
        ),
        isTrue,
      );
    });

    test('refuses corners that go anticlockwise on the screen', () {
      expect(
        facesCamera(
          const IListConst([
            Offset.zero,
            Offset(0, 1),
            Offset(1, 1),
            Offset(1, 0),
          ]),
        ),
        isFalse,
      );
    });

    test('refuses a face seen edge on, or with no corner', () {
      expect(
        facesCamera(
          const IListConst([Offset.zero, Offset(1, 1), Offset(2, 2)]),
        ),
        isFalse,
      );
      expect(facesCamera(const IList.empty()), isFalse);
    });
  });
}
