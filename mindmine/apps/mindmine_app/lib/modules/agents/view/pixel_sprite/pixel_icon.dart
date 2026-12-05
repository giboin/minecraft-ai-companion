import 'package:flutter/widgets.dart';
import 'package:mindmine/modules/agents/view/pixel_sprite/pixel_sprite.dart';
import 'package:mindmine/modules/agents/view/pixel_sprite/pixel_sprite_painter.dart';

class PixelIcon extends StatelessWidget {
  const PixelIcon({required this.sprite, required this.size, super.key});

  final PixelSprite sprite;
  final double size;

  @override
  Widget build(BuildContext context) {
    return CustomPaint(
      size: .square(size),
      painter: PixelSpritePainter(sprite),
    );
  }
}
