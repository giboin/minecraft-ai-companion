import 'package:flutter/material.dart';
import 'package:mindmine_theme/src/theme/themes_data.dart';

const _glowStops = [0.0, 0.62];
const _mainGlowAlpha = 0.42;
const _mainGlowCenter = Alignment(-0.84, -1.1);
const _mainGlowRadius = 1.1;
const _warmGlowAlpha = 0.16;
const _warmGlowCenter = Alignment(1.08, 1.08);
const _warmGlowRadius = 0.95;
const _coolGlowAlpha = 0.2;
const _coolGlowCenter = Alignment(0.44, -1.16);
const _coolGlowRadius = 0.8;

class AppBackdrop extends StatelessWidget {
  const AppBackdrop({required this.child, super.key});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colors;

    return ColoredBox(
      color: colors.background,
      child: _Glow(
        color: colors.primaryShade.withValues(alpha: _mainGlowAlpha),
        center: _mainGlowCenter,
        radius: _mainGlowRadius,
        child: _Glow(
          color: colors.glowWarm.withValues(alpha: _warmGlowAlpha),
          center: _warmGlowCenter,
          radius: _warmGlowRadius,
          child: _Glow(
            color: colors.glowCool.withValues(alpha: _coolGlowAlpha),
            center: _coolGlowCenter,
            radius: _coolGlowRadius,
            child: child,
          ),
        ),
      ),
    );
  }
}

class _Glow extends StatelessWidget {
  const _Glow({
    required this.color,
    required this.center,
    required this.radius,
    required this.child,
  });

  final Color color;
  final Alignment center;
  final double radius;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: BoxDecoration(
        gradient: RadialGradient(
          center: center,
          radius: radius,
          colors: [color, color.withValues(alpha: 0)],
          stops: _glowStops,
        ),
      ),
      child: child,
    );
  }
}
