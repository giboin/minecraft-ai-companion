import 'package:flutter/material.dart';
import 'package:mindmine_theme/src/theme/tokens/colors.dart';
import 'package:mindmine_theme/src/theme/tokens/edge_inserts.dart';
import 'package:mindmine_theme/src/theme/tokens/spacing.dart';
import 'package:mindmine_theme/src/theme/tokens/text_styles.dart';

ThemeData get appTheme {
  const colorsData = ThemeColorsData.light();

  return _getThemeDataFromColors(colorsData);
}

ThemeData _getThemeDataFromColors(ThemeColorsData colorsData) {
  return ThemeData(
    colorScheme: colorsData.colorsScheme,
    brightness: colorsData.brightness,
    fontFamily: 'WorkSans',
    package: 'mindmine_theme',
    // ignore: mindmine_lints/avoid_comments, a workaround
    // Material makes the tap targets smaller than 48 px on a desktop.
    visualDensity: .standard,
    materialTapTargetSize: .padded,
    extensions: [
      ThemeColorsDataExtension(colors: colorsData),
      const ThemeEdgeInsetsDataExtension(
        edgeInsets: ThemeEdgeInsetsData.regular(),
      ),
    ],
  );
}

extension ThemeDataX on ThemeData {
  // ignore: avoid-non-null-assertion, ok for extensions
  ThemeColorsData get colors => extension<ThemeColorsDataExtension>()!.colors;

  ThemeEdgeInsetsData get edgeInsets =>
      // ignore: avoid-non-null-assertion, ok for extensions
      extension<ThemeEdgeInsetsDataExtension>()!.edgeInsets;

  ThemeSpacing get spacing => const ThemeSpacing();

  ThemeTextStyles get textStyles => const ThemeTextStyles();

  ScrollPhysics get defaultScrollPhysics =>
      const BouncingScrollPhysics(parent: AlwaysScrollableScrollPhysics());
}
