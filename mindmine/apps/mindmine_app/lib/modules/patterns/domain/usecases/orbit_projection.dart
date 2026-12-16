import 'dart:math';
import 'dart:ui';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/block_look.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';

typedef Orbit = ({double yaw, double pitch});

typedef OrbitFrame = ({
  LookPoint centre,
  double scale,
  Offset origin,
  Orbit orbit,
});

typedef ProjectedPoint = ({Offset position, double depth});

const restingOrbit = (yaw: -pi / 6, pitch: pi / 6);
const _highestPitch = pi / 2;
const _lowestPitch = -pi / 2;
const _radiansPerPixel = 0.01;

Orbit draggedOrbit(Orbit orbit, Offset delta) => (
  yaw: orbit.yaw + delta.dx * _radiansPerPixel,
  pitch: (orbit.pitch + delta.dy * _radiansPerPixel).clamp(
    _lowestPitch,
    _highestPitch,
  ),
);

Orbit turnedOrbit(Orbit orbit, int quarterTurns) =>
    (yaw: orbit.yaw + quarterTurns * pi / 2, pitch: orbit.pitch);

// ignore: mindmine_lints/avoid_comments, a workaround
// The box of the cells and the scale that fits it in the size at each angle:
// the scale comes from the diagonal, so that a turn does not zoom.
OrbitFrame? orbitFrame({
  required Iterable<CellPosition> positions,
  required Size size,
  required Orbit orbit,
  required double padding,
  required double largestBlock,
}) {
  final rights = positions.map((position) => position.right);
  final ups = positions.map((position) => position.up);
  final forwards = positions.map((position) => position.forward);
  if (rights.isEmpty) return null;
  final low = (
    right: rights.reduce(min),
    up: ups.reduce(min),
    forward: forwards.reduce(min),
  );
  final high = (
    right: rights.reduce(max) + 1,
    up: ups.reduce(max) + 1,
    forward: forwards.reduce(max) + 1,
  );
  final diagonal = sqrt(
    pow(high.right - low.right, 2) +
        pow(high.up - low.up, 2) +
        pow(high.forward - low.forward, 2),
  );
  final room = min(size.width, size.height) - padding * 2;
  if (room <= 0) return null;

  return (
    centre: (
      right: (low.right + high.right) / 2,
      up: (low.up + high.up) / 2,
      forward: (low.forward + high.forward) / 2,
    ),
    scale: min(room / diagonal, largestBlock),
    origin: size.center(.zero),
    orbit: orbit,
  );
}

// ignore: mindmine_lints/avoid_comments, a workaround
// The camera turns about the vertical axis (yaw), then looks down (pitch).
// It stands back, so what is farther has a larger depth.
ProjectedPoint projectPoint(LookPoint point, OrbitFrame frame) {
  final (right, up, forward) = (
    point.right - frame.centre.right,
    point.up - frame.centre.up,
    point.forward - frame.centre.forward,
  );
  final (yawCos, yawSin) = (cos(frame.orbit.yaw), sin(frame.orbit.yaw));
  final (pitchCos, pitchSin) = (cos(frame.orbit.pitch), sin(frame.orbit.pitch));
  final across = right * yawCos - forward * yawSin;
  final away = right * yawSin + forward * yawCos;
  final height = up * pitchCos + away * pitchSin;

  return (
    position: frame.origin + Offset(across, -height) * frame.scale,
    depth: away * pitchCos - up * pitchSin,
  );
}

// ignore: mindmine_lints/avoid_comments, a workaround
// A face turns its front to the camera when its corners go clockwise on the
// screen, where y goes down.
bool facesCamera(IList<Offset> corners) =>
    corners.indexed.fold<double>(0, (area, indexed) {
      final (index, corner) = indexed;
      final next = corners.getOrNull((index + 1) % corners.length) ?? corner;

      return area + corner.dx * next.dy - next.dx * corner.dy;
    }) >
    0;
