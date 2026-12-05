import 'package:flutter/material.dart';
import 'package:mindmine_theme/src/theme/data/colors.dart';
import 'package:mindmine_theme/src/theme/tokens/colors.dart';

const _glassTopAlpha = 0.085;
const _glassBottomAlpha = 0.03;
const _glassBorderAlpha = 0.1;
const _glassShadowAlpha = 0.38;
const _glassShadowBlur = 36.0;
const _glassShadowOffset = Offset(0, 14);
const _tintTopAlpha = 0.2;
const _wellAlpha = 0.28;
const _wellBorderAlpha = 0.06;
const _controlTopAlpha = 0.13;
const _controlBottomAlpha = 0.05;
const _disabledAlpha = 0.06;
const _sidebarAlpha = 0.6;

class ThemeSurfaces {
  const ThemeSurfaces(this._colors);

  static const double panelRadius = 14;

  static const double controlRadius = 10;
  static const double wellRadius = 8;
  static const double dialogRadius = 18;
  final ThemeColorsData _colors;

  Color get hairline => _colors.foreground.withValues(alpha: _glassBorderAlpha);

  BoxDecoration glass({
    required bool isOpaque,
    double radius = panelRadius,
    bool isTinted = false,
  }) {
    final glassColor = isTinted ? _colors.primary : _colors.foreground;

    return BoxDecoration(
      color: isOpaque ? _colors.muted : null,
      gradient: isOpaque
          ? null
          : LinearGradient(
              begin: isTinted ? .centerLeft : .topCenter,
              end: isTinted ? .centerRight : .bottomCenter,
              colors: [
                glassColor.withValues(
                  alpha: isTinted ? _tintTopAlpha : _glassTopAlpha,
                ),
                _colors.foreground.withValues(alpha: _glassBottomAlpha),
              ],
            ),
      border: .all(color: hairline),
      borderRadius: .all(.circular(radius)),
      boxShadow: [
        BoxShadow(
          color: ThemeColorsPrimitives.black.withValues(
            alpha: _glassShadowAlpha,
          ),
          blurRadius: _glassShadowBlur,
          offset: _glassShadowOffset,
        ),
      ],
    );
  }

  BoxDecoration get sidebar => BoxDecoration(
    color: _colors.muted.withValues(alpha: _sidebarAlpha),
    border: Border(right: BorderSide(color: hairline)),
  );

  BoxDecoration well({double radius = wellRadius}) => BoxDecoration(
    color: ThemeColorsPrimitives.black.withValues(alpha: _wellAlpha),
    border: .all(color: _colors.foreground.withValues(alpha: _wellBorderAlpha)),
    borderRadius: .all(.circular(radius)),
  );

  BoxDecoration primaryControl({required bool isEnabled}) => BoxDecoration(
    color: isEnabled
        ? null
        : _colors.foreground.withValues(alpha: _disabledAlpha),
    gradient: isEnabled
        ? LinearGradient(
            begin: .topCenter,
            end: .bottomCenter,
            colors: [_colors.primaryHighlight, _colors.primaryShade],
          )
        : null,
    borderRadius: const .all(.circular(controlRadius)),
  );

  BoxDecoration glassControl({required bool isEnabled}) => BoxDecoration(
    color: isEnabled
        ? null
        : _colors.foreground.withValues(alpha: _disabledAlpha),
    gradient: isEnabled
        ? LinearGradient(
            begin: .topCenter,
            end: .bottomCenter,
            colors: [
              _colors.foreground.withValues(alpha: _controlTopAlpha),
              _colors.foreground.withValues(alpha: _controlBottomAlpha),
            ],
          )
        : null,
    border: .all(color: hairline),
    borderRadius: const .all(.circular(controlRadius)),
  );
}
