import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine_theme/src/theme/data/colors.dart';
import 'package:mindmine_theme/src/utils/named.dart';

class ThemeColorsData with EquatableMixin {
  const ThemeColorsData({
    required this.brightness,
    required this.background,
    required this.foreground,
    required this.border,
    required this.primary,
    required this.primaryForeground,
    required this.secondary,
    required this.secondaryForeground,
    required this.muted,
    required this.mutedForeground,
    required this.destructive,
    required this.destructiveForeground,
    required this.success,
    required this.warning,
    required this.input,
    required this.ring,
    required this.primary4,
    required this.primary3,
    required this.primary1,
    required this.primary2,
  }) : transparent = ThemeColorsPrimitives.transparent;

  const ThemeColorsData.light()
    : brightness = Brightness.light,
      background = ThemeColorsPrimitives.white,
      foreground = const Color(0xFF09090B),
      border = const Color(0xFFE4E4E7),
      primary = ThemeColorsPrimitives.blue,
      primaryForeground = const Color(0xFFFAFAFA),
      secondary = ThemeColorsPrimitives.white,
      secondaryForeground = ThemeColorsPrimitives.blue,
      muted = const Color(0xFFF4F4F5),
      mutedForeground = const Color(0xFF71717A),
      destructive = const Color(0xFFDC2626),
      destructiveForeground = const Color(0xFFFAFAFA),
      success = ThemeColorsPrimitives.green,
      warning = ThemeColorsPrimitives.orange,
      input = const Color(0xFFD4D4D8),
      ring = const Color(0xFFA1A1AA),
      transparent = ThemeColorsPrimitives.transparent,
      primary4 = ThemeColorsPrimitives.pink,
      primary3 = ThemeColorsPrimitives.yellow,
      primary1 = ThemeColorsPrimitives.blue,
      primary2 = ThemeColorsPrimitives.red;

  final Brightness brightness;

  final Color background;

  final Color foreground;

  final Color border;

  final Color primary;

  final Color primaryForeground;

  final Color secondary;

  final Color secondaryForeground;

  final Color muted;

  final Color mutedForeground;

  final Color destructive;

  final Color destructiveForeground;

  final Color success;

  final Color warning;

  final Color input;

  final Color ring;

  final Color transparent;

  final Color primary4;

  final Color primary3;

  final Color primary1;

  final Color primary2;

  ColorScheme get colorsScheme => ColorScheme(
    brightness: brightness,
    primary: primary,
    onPrimary: primaryForeground,
    secondary: secondary,
    onSecondary: secondaryForeground,
    error: destructive,
    onError: destructiveForeground,
    surface: background,
    onSurface: foreground,
    onSurfaceVariant: mutedForeground,
    surfaceContainerHighest: muted,
    tertiary: muted,
    onTertiary: mutedForeground,
    outline: border,
    outlineVariant: input,
    shadow: ring,
  );

  @override
  List<Color> get props => namedProps.map((named) => named.value).toList();

  IList<Named<Color>> get namedProps => [
    background.named('background'),
    foreground.named('foreground'),
    border.named('border'),
    primary.named('primary'),
    primaryForeground.named('primaryForeground'),
    secondary.named('secondary'),
    secondaryForeground.named('secondaryForeground'),
    muted.named('muted'),
    mutedForeground.named('mutedForeground'),
    destructive.named('destructive'),
    destructiveForeground.named('destructiveForeground'),
    success.named('success'),
    warning.named('warning'),
    input.named('input'),
    ring.named('ring'),
    primary4.named('primary4'),
    primary3.named('primary3'),
    primary1.named('primary1'),
    primary2.named('primary2'),
    transparent.named('transparent'),
  ].lock;
}

class ThemeColorsDataExtension
    extends ThemeExtension<ThemeColorsDataExtension> {
  const ThemeColorsDataExtension({required this.colors});

  final ThemeColorsData colors;

  @override
  ThemeColorsDataExtension copyWith({ThemeColorsData? colors}) {
    return ThemeColorsDataExtension(colors: colors ?? this.colors);
  }

  @override
  ThemeColorsDataExtension lerp(
    ThemeExtension<ThemeColorsDataExtension>? other,
    double t,
    // ignore: avoid-long-functions , no choice for lerp
  ) {
    final scopedOther = other as ThemeColorsDataExtension?;

    return ThemeColorsDataExtension(
      colors: ThemeColorsData(
        brightness: t < 0.5
            ? colors.brightness
            : (scopedOther?.colors.brightness ?? colors.brightness),
        background:
            Color.lerp(colors.background, scopedOther?.colors.background, t) ??
            colors.background,
        foreground:
            Color.lerp(colors.foreground, scopedOther?.colors.foreground, t) ??
            colors.foreground,
        border:
            Color.lerp(colors.border, scopedOther?.colors.border, t) ??
            colors.border,
        primary:
            Color.lerp(colors.primary, scopedOther?.colors.primary, t) ??
            colors.primary,
        primaryForeground:
            Color.lerp(
              colors.primaryForeground,
              scopedOther?.colors.primaryForeground,
              t,
            ) ??
            colors.primaryForeground,
        secondary:
            Color.lerp(colors.secondary, scopedOther?.colors.secondary, t) ??
            colors.secondary,
        secondaryForeground:
            Color.lerp(
              colors.secondaryForeground,
              scopedOther?.colors.secondaryForeground,
              t,
            ) ??
            colors.secondaryForeground,
        muted:
            Color.lerp(colors.muted, scopedOther?.colors.muted, t) ??
            colors.muted,
        mutedForeground:
            Color.lerp(
              colors.mutedForeground,
              scopedOther?.colors.mutedForeground,
              t,
            ) ??
            colors.mutedForeground,
        destructive:
            Color.lerp(
              colors.destructive,
              scopedOther?.colors.destructive,
              t,
            ) ??
            colors.destructive,
        destructiveForeground:
            Color.lerp(
              colors.destructiveForeground,
              scopedOther?.colors.destructiveForeground,
              t,
            ) ??
            colors.destructiveForeground,
        success:
            Color.lerp(colors.success, scopedOther?.colors.success, t) ??
            colors.success,
        warning:
            Color.lerp(colors.warning, scopedOther?.colors.warning, t) ??
            colors.warning,
        input:
            Color.lerp(colors.input, scopedOther?.colors.input, t) ??
            colors.input,
        ring:
            Color.lerp(colors.ring, scopedOther?.colors.ring, t) ?? colors.ring,
        primary4:
            Color.lerp(colors.primary4, scopedOther?.colors.primary4, t) ??
            colors.primary4,
        primary3:
            Color.lerp(colors.primary3, scopedOther?.colors.primary3, t) ??
            colors.primary3,
        primary1:
            Color.lerp(colors.primary1, scopedOther?.colors.primary1, t) ??
            colors.primary1,
        primary2:
            Color.lerp(colors.primary2, scopedOther?.colors.primary2, t) ??
            colors.primary2,
      ),
    );
  }
}
