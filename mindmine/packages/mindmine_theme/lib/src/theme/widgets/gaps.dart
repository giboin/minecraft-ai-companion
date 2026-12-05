import 'package:flutter/material.dart';
import 'package:gap/gap.dart';
import 'package:mindmine_theme/src/theme/data/dimensions.dart';

enum GapRenderMode { box, sliver }

// ignore: prefer-sliver-prefix, not a Sliver in most cases
class AppGap extends StatelessWidget {
  const AppGap.g0_5({this.renderMode = GapRenderMode.box, super.key})
    : spacing = ThemeDimensionsPrimitives.dimension0_5;

  const AppGap.g1({this.renderMode = GapRenderMode.box, super.key})
    : spacing = ThemeDimensionsPrimitives.dimension1;

  const AppGap.g1_5({this.renderMode = GapRenderMode.box, super.key})
    : spacing = ThemeDimensionsPrimitives.dimension1_5;

  const AppGap.g2({this.renderMode = GapRenderMode.box, super.key})
    : spacing = ThemeDimensionsPrimitives.dimension2;

  const AppGap.g2_5({this.renderMode = GapRenderMode.box, super.key})
    : spacing = ThemeDimensionsPrimitives.dimension2_5;

  const AppGap.g3({this.renderMode = GapRenderMode.box, super.key})
    : spacing = ThemeDimensionsPrimitives.dimension3;

  const AppGap.g4({this.renderMode = GapRenderMode.box, super.key})
    : spacing = ThemeDimensionsPrimitives.dimension4;

  const AppGap.g5({this.renderMode = GapRenderMode.box, super.key})
    : spacing = ThemeDimensionsPrimitives.dimension5;

  const AppGap.g6({this.renderMode = GapRenderMode.box, super.key})
    : spacing = ThemeDimensionsPrimitives.dimension6;

  const AppGap.g7({this.renderMode = GapRenderMode.box, super.key})
    : spacing = ThemeDimensionsPrimitives.dimension7;

  const AppGap.g8({this.renderMode = GapRenderMode.box, super.key})
    : spacing = ThemeDimensionsPrimitives.dimension8;

  final double spacing;
  final GapRenderMode renderMode;

  @override
  Widget build(BuildContext context) {
    return switch (renderMode) {
      .box => Gap(spacing),
      .sliver => SliverGap(spacing),
    };
  }
}
