import 'package:flutter/widgets.dart';
import 'package:mindmine/modules/agents/view/pixel_sprite/pixel_sprite.dart';

class PixelSpritePainter extends CustomPainter {
  const PixelSpritePainter(this.sprite);

  final PixelSprite sprite;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty || sprite.width == 0 || sprite.height == 0) return;
    canvas
      ..save()
      ..scale(size.width / sprite.width, size.height / sprite.height);
    for (final layer in sprite.layers) {
      canvas.drawPath(
        layer.path,
        Paint()
          ..color = layer.color
          ..isAntiAlias = false,
      );
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(PixelSpritePainter oldDelegate) =>
      oldDelegate.sprite != sprite;
}
