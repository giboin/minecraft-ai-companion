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
    required this.glowCool,
    required this.glowWarm,
    required this.primaryHighlight,
    required this.primaryShade,
  }) : transparent = ThemeColorsPrimitives.transparent;

  const ThemeColorsData.dark()
    : brightness = Brightness.dark,
      background = const Color(0xFF17141F),
      foreground = const Color(0xFFEEEAF7),
      border = const Color(0xFF3B3350),
      primary = const Color(0xFFB49CFF),
      primaryForeground = const Color(0xFF17141F),
      secondary = const Color(0xFF2A2340),
      secondaryForeground = const Color(0xFFEEEAF7),
      muted = const Color(0xFF221D2E),
      mutedForeground = const Color(0xFFADA6C0),
      destructive = const Color(0xFFFF9C8F),
      destructiveForeground = const Color(0xFF17141F),
      success = const Color(0xFF7BE08F),
      warning = const Color(0xFFF5C26B),
      input = const Color(0xFF3B3350),
      ring = const Color(0xFFB49CFF),
      transparent = ThemeColorsPrimitives.transparent,
      glowCool = const Color(0xFF5A8CFF),
      glowWarm = const Color(0xFFFF78CD),
      primaryHighlight = const Color(0xFFCDBDFF),
      primaryShade = const Color(0xFF9F82F4);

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

  final Color glowCool;

  final Color glowWarm;

  final Color primaryHighlight;

  final Color primaryShade;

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
    glowCool.named('glowCool'),
    glowWarm.named('glowWarm'),
    primaryHighlight.named('primaryHighlight'),
    primaryShade.named('primaryShade'),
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
        glowCool:
            Color.lerp(colors.glowCool, scopedOther?.colors.glowCool, t) ??
            colors.glowCool,
        glowWarm:
            Color.lerp(colors.glowWarm, scopedOther?.colors.glowWarm, t) ??
            colors.glowWarm,
        primaryHighlight:
            Color.lerp(
              colors.primaryHighlight,
              scopedOther?.colors.primaryHighlight,
              t,
            ) ??
            colors.primaryHighlight,
        primaryShade:
            Color.lerp(
              colors.primaryShade,
              scopedOther?.colors.primaryShade,
              t,
            ) ??
            colors.primaryShade,
      ),
    );
  }
}
