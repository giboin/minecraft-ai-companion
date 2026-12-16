import 'package:flutter/rendering.dart';

const _outlineWidth = 2.0;
const _groundWidth = 3.0;
const _dash = 8.0;
const _gap = 5.0;
const _previewAlpha = 0.18;

typedef PlaneOutline = ({Rect area, Color color});

// ignore: mindmine_lints/avoid_comments, a workaround
// What lies over the cells of the grid: the zone under the pointer or
// selected, the rectangle being drawn, and the ground in a front view.
class PlaneOverlayPainter extends CustomPainter {
  const PlaneOverlayPainter({
    required this.outline,
    required this.preview,
    required this.previewColor,
    required this.groundY,
    required this.groundColor,
  });

  final PlaneOutline? outline;
  final Rect? preview;
  final Color previewColor;
  final double? groundY;
  final Color groundColor;

  @override
  void paint(Canvas canvas, Size size) {
    final outline = this.outline;
    if (outline != null) {
      canvas.drawRect(
        outline.area.deflate(_outlineWidth / 2),
        Paint()
          ..style = .stroke
          ..strokeWidth = _outlineWidth
          ..color = outline.color,
      );
    }
    final preview = this.preview;
    if (preview != null) {
      canvas
        ..drawRect(
          preview,
          Paint()..color = previewColor.withValues(alpha: _previewAlpha),
        )
        ..drawRect(
          preview.deflate(_outlineWidth / 2),
          Paint()
            ..style = .stroke
            ..strokeWidth = _outlineWidth
            ..color = previewColor,
        );
    }
    final groundY = this.groundY;
    if (groundY != null) {
      final paint = Paint()
        ..color = groundColor
        ..strokeWidth = _groundWidth;
      for (
        var dashStart = 0.0;
        dashStart < size.width;
        dashStart += _dash + _gap
      ) {
        canvas.drawLine(
          Offset(dashStart, groundY),
          Offset((dashStart + _dash).clamp(0, size.width), groundY),
          paint,
        );
      }
    }
  }

  @override
  bool shouldRepaint(PlaneOverlayPainter oldDelegate) =>
      oldDelegate.outline != outline ||
      oldDelegate.preview != preview ||
      oldDelegate.groundY != groundY ||
      oldDelegate.previewColor != previewColor ||
      oldDelegate.groundColor != groundColor;
}
