import 'package:flutter/material.dart';
import 'package:mindmine_theme/src/theme/themes_data.dart';
import 'package:mindmine_theme/src/theme/tokens/surfaces.dart';

class GlassPanel extends StatelessWidget {
  const GlassPanel({
    required this.child,
    this.padding,
    this.radius = ThemeSurfaces.panelRadius,
    this.isTinted = false,
    super.key,
  });

  final Widget child;
  final EdgeInsetsGeometry? padding;
  final double radius;
  final bool isTinted;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return DecoratedBox(
      decoration: theme.surfaces.glass(
        isOpaque: MediaQuery.highContrastOf(context),
        radius: radius,
        isTinted: isTinted,
      ),
      child: Padding(padding: padding ?? theme.edgeInsets.p4, child: child),
    );
  }
}
