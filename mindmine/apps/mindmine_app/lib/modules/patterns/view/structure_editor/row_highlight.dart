import 'package:flutter/material.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

BoxDecoration rowHighlight(
  ThemeData theme, {
  required bool isFilled,
  required bool isOutlined,
}) => BoxDecoration(
  color: isFilled ? theme.colors.secondary : null,
  borderRadius: const .all(.circular(ThemeSurfaces.wellRadius)),
  border: .all(color: isOutlined ? theme.colors.primary : Colors.transparent),
);
