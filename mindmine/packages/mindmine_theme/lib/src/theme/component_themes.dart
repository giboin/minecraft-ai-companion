import 'package:flutter/material.dart';
import 'package:mindmine_theme/src/theme/data/dimensions.dart';
import 'package:mindmine_theme/src/theme/tokens/colors.dart';
import 'package:mindmine_theme/src/theme/tokens/surfaces.dart';
import 'package:mindmine_theme/src/theme/tokens/text_styles.dart';

const _buttonMinimumSize = Size(
  ThemeDimensionsPrimitives.dimension16,
  ThemeDimensionsPrimitives.dimension11,
);
const _buttonPadding = EdgeInsets.symmetric(
  horizontal: ThemeDimensionsPrimitives.dimension4,
  vertical: ThemeDimensionsPrimitives.dimension2,
);
const _buttonShape = RoundedRectangleBorder(
  borderRadius: .all(.circular(ThemeSurfaces.controlRadius)),
);
const _inputPadding = EdgeInsets.all(ThemeDimensionsPrimitives.dimension3);
const _fontFamily = 'packages/mindmine_theme/WorkSans';
const _primaryShadowAlpha = 0.45;
const _primaryElevation = 6.0;
const _focusBorderWidth = 1.5;
const _selectedSegmentAlpha = 0.22;

FilledButtonThemeData filledButtonThemeOf(
  ThemeColorsData colors,
  ThemeSurfaces surfaces,
) => FilledButtonThemeData(
  style: ButtonStyle(
    minimumSize: const WidgetStatePropertyAll(_buttonMinimumSize),
    padding: const WidgetStatePropertyAll(_buttonPadding),
    shape: const WidgetStatePropertyAll(_buttonShape),
    textStyle: WidgetStatePropertyAll(
      const ThemeTextStyles().bodyStrong().copyWith(fontFamily: _fontFamily),
    ),
    backgroundColor: WidgetStatePropertyAll(colors.transparent),
    foregroundColor: WidgetStateProperty.resolveWith(
      (states) => states.contains(WidgetState.disabled)
          ? colors.mutedForeground
          : colors.primaryForeground,
    ),
    shadowColor: WidgetStatePropertyAll(
      colors.primaryShade.withValues(alpha: _primaryShadowAlpha),
    ),
    elevation: WidgetStateProperty.resolveWith(
      (states) => states.contains(WidgetState.disabled) ? 0 : _primaryElevation,
    ),
    backgroundBuilder: (_, states, child) => DecoratedBox(
      decoration: surfaces.primaryControl(
        isEnabled: !states.contains(WidgetState.disabled),
      ),
      child: child,
    ),
  ),
);

OutlinedButtonThemeData outlinedButtonThemeOf(
  ThemeColorsData colors,
  ThemeSurfaces surfaces,
) => OutlinedButtonThemeData(
  style: ButtonStyle(
    minimumSize: const WidgetStatePropertyAll(_buttonMinimumSize),
    padding: const WidgetStatePropertyAll(_buttonPadding),
    shape: const WidgetStatePropertyAll(_buttonShape),
    side: const WidgetStatePropertyAll(.none),
    textStyle: WidgetStatePropertyAll(
      const ThemeTextStyles().body().copyWith(fontFamily: _fontFamily),
    ),
    foregroundColor: WidgetStateProperty.resolveWith(
      (states) => states.contains(WidgetState.disabled)
          ? colors.mutedForeground
          : colors.foreground,
    ),
    backgroundBuilder: (_, states, child) => DecoratedBox(
      decoration: surfaces.glassControl(
        isEnabled: !states.contains(WidgetState.disabled),
      ),
      child: child,
    ),
  ),
);

TextButtonThemeData textButtonThemeOf(ThemeColorsData colors) =>
    TextButtonThemeData(
      style: ButtonStyle(
        minimumSize: const WidgetStatePropertyAll(_buttonMinimumSize),
        shape: const WidgetStatePropertyAll(_buttonShape),
        textStyle: WidgetStatePropertyAll(
          const ThemeTextStyles().body().copyWith(fontFamily: _fontFamily),
        ),
        foregroundColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.disabled)
              ? colors.mutedForeground
              : colors.primary,
        ),
      ),
    );

InputDecorationThemeData inputDecorationThemeOf(
  ThemeColorsData colors,
  ThemeSurfaces surfaces,
) {
  OutlineInputBorder border(Color color, {double width = 1}) =>
      OutlineInputBorder(
        borderRadius: const .all(.circular(ThemeSurfaces.controlRadius)),
        borderSide: BorderSide(color: color, width: width),
      );

  return InputDecorationThemeData(
    filled: true,
    fillColor: surfaces.well().color,
    isDense: true,
    contentPadding: _inputPadding,
    hintStyle: const ThemeTextStyles().body(color: colors.mutedForeground),
    border: border(surfaces.hairline),
    enabledBorder: border(surfaces.hairline),
    disabledBorder: border(colors.transparent),
    focusedBorder: border(colors.ring, width: _focusBorderWidth),
  );
}

DialogThemeData dialogThemeOf(ThemeColorsData colors, ThemeSurfaces surfaces) =>
    DialogThemeData(
      backgroundColor: colors.secondary,
      surfaceTintColor: colors.transparent,
      titleTextStyle: const ThemeTextStyles()
          .title(color: colors.foreground)
          .copyWith(fontFamily: _fontFamily),
      contentTextStyle: const ThemeTextStyles()
          .body(color: colors.secondaryForeground)
          .copyWith(fontFamily: _fontFamily),
      shape: RoundedRectangleBorder(
        borderRadius: const .all(.circular(ThemeSurfaces.dialogRadius)),
        side: BorderSide(color: surfaces.hairline),
      ),
    );

PopupMenuThemeData popupMenuThemeOf(
  ThemeColorsData colors,
  ThemeSurfaces surfaces,
) => PopupMenuThemeData(
  color: colors.secondary,
  surfaceTintColor: colors.transparent,
  textStyle: const ThemeTextStyles().body(color: colors.foreground),
  shape: RoundedRectangleBorder(
    borderRadius: const .all(.circular(ThemeSurfaces.panelRadius)),
    side: BorderSide(color: surfaces.hairline),
  ),
);

TooltipThemeData tooltipThemeOf(ThemeColorsData colors) => TooltipThemeData(
  decoration: BoxDecoration(
    color: colors.secondary,
    border: .all(color: colors.border),
    borderRadius: const .all(.circular(ThemeSurfaces.wellRadius)),
  ),
  textStyle: const ThemeTextStyles().caption(color: colors.foreground),
);

SegmentedButtonThemeData segmentedButtonThemeOf(
  ThemeColorsData colors,
  ThemeSurfaces surfaces,
) => SegmentedButtonThemeData(
  style: ButtonStyle(
    minimumSize: const WidgetStatePropertyAll(_buttonMinimumSize),
    shape: const WidgetStatePropertyAll(_buttonShape),
    side: WidgetStatePropertyAll(BorderSide(color: surfaces.hairline)),
    textStyle: WidgetStatePropertyAll(
      const ThemeTextStyles().bodyStrong().copyWith(fontFamily: _fontFamily),
    ),
    backgroundColor: WidgetStateProperty.resolveWith(
      (states) => states.contains(WidgetState.selected)
          ? colors.primary.withValues(alpha: _selectedSegmentAlpha)
          : surfaces.well().color,
    ),
    foregroundColor: WidgetStateProperty.resolveWith(
      (states) => states.contains(WidgetState.selected)
          ? colors.foreground
          : colors.mutedForeground,
    ),
  ),
);
