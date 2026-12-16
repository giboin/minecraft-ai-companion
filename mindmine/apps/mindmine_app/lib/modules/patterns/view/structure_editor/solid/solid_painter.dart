import 'dart:ui' as ui;

import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/rendering.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/orbit_projection.dart';
import 'package:mindmine/modules/patterns/domain/usecases/solid_mesh.dart';
import 'package:mindmine/modules/patterns/infra/texture_atlas.dart';

const _padding = 12.0;
const _largestBlock = 40.0;
const _edgeWidth = 0.6;
const _edgeAlpha = 0.35;
const _textureInset = 0.05;
const _textureEnd = atlasTile - _textureInset;
final _triangleCorners = [0, 1, 2, 0, 2, 3].lock;
const _identity = <double>[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

typedef _ShownFace = ({MeshFace face, IList<Offset> corners, double depth});

class SolidPainter extends CustomPainter {
  SolidPainter({
    required this.mesh,
    required this.positions,
    required this.atlas,
    required this.orbit,
    required this.edgeColor,
  }) : super(repaint: orbit);

  final IList<MeshFace> mesh;
  final IList<CellPosition> positions;
  final TextureAtlas? atlas;
  final ValueListenable<Orbit> orbit;
  final Color edgeColor;

  @override
  void paint(Canvas canvas, Size size) {
    final frame = orbitFrame(
      positions: positions,
      size: size,
      orbit: orbit.value,
      padding: _padding,
      largestBlock: _largestBlock,
    );
    if (frame == null) return;
    final shown = _shownFaces(frame);
    canvas.drawVertices(_vertices(shown), .modulate, _surface());
    final edge = Paint()
      ..style = .stroke
      ..strokeWidth = _edgeWidth
      ..color = edgeColor.withValues(alpha: _edgeAlpha);
    for (final shownFace in shown) {
      if (shownFace.face.texture == blankTexture) {
        canvas.drawPath(
          Path()..addPolygon(shownFace.corners.unlockView, true),
          edge,
        );
      }
    }
  }

  // ignore: mindmine_lints/avoid_comments, a workaround
  // The faces that look at the camera, from the farthest to the nearest: a
  // near face paints over a far one.
  IList<_ShownFace> _shownFaces(OrbitFrame frame) => mesh
      .map((face) {
        final points = face.corners.map(
          (corner) => projectPoint(corner, frame),
        );

        return (
          face: face,
          corners: points.map((point) => point.position).toIList(),
          depth: points.map((point) => point.depth).average,
        );
      })
      .where((shownFace) => facesCamera(shownFace.corners))
      .sortedBy<num>((shownFace) => -shownFace.depth)
      .lock;

  ui.Vertices _vertices(IList<_ShownFace> shown) {
    final positions = Float32List(shown.length * _triangleCorners.length * 2);
    final textures = Float32List(positions.length);
    final colors = Int32List(shown.length * _triangleCorners.length);
    for (final (faceIndex, shownFace) in shown.indexed) {
      final tile = atlas?.tileOf(shownFace.face.texture) ?? .zero;
      for (final (cornerIndex, corner) in _triangleCorners.indexed) {
        final vertex = faceIndex * _triangleCorners.length + cornerIndex;
        final position = shownFace.corners.getOrNull(corner) ?? .zero;
        final texturePoint = shownFace.face.texturePoints.getOrNull(corner);
        positions
          ..[vertex * 2] = position.dx
          ..[vertex * 2 + 1] = position.dy;
        textures
          ..[vertex * 2] =
              tile.left +
              (texturePoint?.across ?? 0).clamp(_textureInset, _textureEnd) *
                  tile.width /
                  atlasTile
          ..[vertex * 2 + 1] =
              tile.top +
              (texturePoint?.down ?? 0).clamp(_textureInset, _textureEnd) *
                  tile.height /
                  atlasTile;
        colors[vertex] = shownFace.face.color.toARGB32();
      }
    }

    return ui.Vertices.raw(
      .triangles,
      positions,
      textureCoordinates: textures,
      colors: colors,
    );
  }

  Paint _surface() => switch (atlas) {
    final atlas? =>
      Paint()
        ..shader = ui.ImageShader(
          atlas.image,
          .clamp,
          .clamp,
          Float64List.fromList(_identity),
          filterQuality: .none,
        ),
    null => Paint()..color = const Color(0xFFFFFFFF),
  };

  @override
  bool shouldRepaint(SolidPainter oldDelegate) =>
      oldDelegate.mesh != mesh ||
      oldDelegate.positions != positions ||
      oldDelegate.atlas != atlas ||
      oldDelegate.orbit != orbit ||
      oldDelegate.edgeColor != edgeColor;
}
