import 'package:flutter/material.dart';
import 'package:mindmine_theme/src/theme/component_themes.dart';
import 'package:mindmine_theme/src/theme/tokens/colors.dart';
import 'package:mindmine_theme/src/theme/tokens/edge_inserts.dart';
import 'package:mindmine_theme/src/theme/tokens/spacing.dart';
import 'package:mindmine_theme/src/theme/tokens/surfaces.dart';
import 'package:mindmine_theme/src/theme/tokens/text_styles.dart';

ThemeData get appTheme {
  const colorsData = ThemeColorsData.dark();

  return _getThemeDataFromColors(colorsData);
}

ThemeData _getThemeDataFromColors(ThemeColorsData colorsData) {
  final surfaces = ThemeSurfaces(colorsData);

  return ThemeData(
    colorScheme: colorsData.colorsScheme,
    brightness: colorsData.brightness,
    scaffoldBackgroundColor: colorsData.background,
    fontFamily: 'WorkSans',
    package: 'mindmine_theme',
    // ignore: mindmine_lints/avoid_comments, a workaround
    // Material makes the tap targets smaller than 48 px on a desktop.
    visualDensity: .standard,
    materialTapTargetSize: .padded,
    filledButtonTheme: filledButtonThemeOf(colorsData, surfaces),
    outlinedButtonTheme: outlinedButtonThemeOf(colorsData, surfaces),
    textButtonTheme: textButtonThemeOf(colorsData),
    inputDecorationTheme: inputDecorationThemeOf(colorsData, surfaces),
    dialogTheme: dialogThemeOf(colorsData, surfaces),
    popupMenuTheme: popupMenuThemeOf(colorsData, surfaces),
    tooltipTheme: tooltipThemeOf(colorsData),
    segmentedButtonTheme: segmentedButtonThemeOf(colorsData, surfaces),
    dividerTheme: DividerThemeData(color: surfaces.hairline, space: 1),
    progressIndicatorTheme: ProgressIndicatorThemeData(
      color: colorsData.primary,
      linearTrackColor: colorsData.input,
    ),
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

  ThemeSurfaces get surfaces => ThemeSurfaces(colors);

  ScrollPhysics get defaultScrollPhysics =>
      const BouncingScrollPhysics(parent: AlwaysScrollableScrollPhysics());
}
