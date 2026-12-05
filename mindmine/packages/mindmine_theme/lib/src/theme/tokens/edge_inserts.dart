// ignore_for_file: avoid-long-functions

import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine_theme/src/theme/data/dimensions.dart';
import 'package:mindmine_theme/src/utils/named.dart';

class ThemeEdgeInsetsData with EquatableMixin {
  const ThemeEdgeInsetsData({
    required this.p0_5,
    required this.p1,
    required this.p1_5,
    required this.p2,
    required this.p2_5,
    required this.p3,
    required this.p3_5,
    required this.p4,
    required this.p5,
    required this.p6,
    required this.p7,
    required this.p8,
    required this.p9,
    required this.p10,
    required this.p11,
    required this.p12,
    required this.p14,
    required this.p16,
  });

  const ThemeEdgeInsetsData.regular()
    : p0_5 = const EdgeInsets.all(ThemeDimensionsPrimitives.dimension0_5),
      p1 = const EdgeInsets.all(ThemeDimensionsPrimitives.dimension1),
      p1_5 = const EdgeInsets.all(ThemeDimensionsPrimitives.dimension1_5),
      p2 = const EdgeInsets.all(ThemeDimensionsPrimitives.dimension2),
      p2_5 = const EdgeInsets.all(ThemeDimensionsPrimitives.dimension2_5),
      p3 = const EdgeInsets.all(ThemeDimensionsPrimitives.dimension3),
      p3_5 = const EdgeInsets.all(ThemeDimensionsPrimitives.dimension3_5),
      p4 = const EdgeInsets.all(ThemeDimensionsPrimitives.dimension4),
      p5 = const EdgeInsets.all(ThemeDimensionsPrimitives.dimension5),
      p6 = const EdgeInsets.all(ThemeDimensionsPrimitives.dimension6),
      p7 = const EdgeInsets.all(ThemeDimensionsPrimitives.dimension7),
      p8 = const EdgeInsets.all(ThemeDimensionsPrimitives.dimension8),
      p9 = const EdgeInsets.all(ThemeDimensionsPrimitives.dimension9),
      p10 = const EdgeInsets.all(ThemeDimensionsPrimitives.dimension10),
      p11 = const EdgeInsets.all(ThemeDimensionsPrimitives.dimension11),
      p12 = const EdgeInsets.all(ThemeDimensionsPrimitives.dimension12),
      p14 = const EdgeInsets.all(ThemeDimensionsPrimitives.dimension14),
      p16 = const EdgeInsets.all(ThemeDimensionsPrimitives.dimension16);

  final EdgeInsets p0_5;

  final EdgeInsets p1;

  final EdgeInsets p1_5;

  final EdgeInsets p2;

  final EdgeInsets p2_5;

  final EdgeInsets p3;

  final EdgeInsets p3_5;

  final EdgeInsets p4;

  final EdgeInsets p5;

  final EdgeInsets p6;

  final EdgeInsets p7;

  final EdgeInsets p8;

  final EdgeInsets p9;

  final EdgeInsets p10;

  final EdgeInsets p11;

  final EdgeInsets p12;

  final EdgeInsets p14;

  final EdgeInsets p16;

  IList<Named<EdgeInsets>> get namedProps => [
    p0_5.named('p0_5'),
    p1.named('p1'),
    p1_5.named('p1_5'),
    p2.named('p2'),
    p2_5.named('p2_5'),
    p3.named('p3'),
    p3_5.named('p3_5'),
    p4.named('p4'),
    p5.named('p5'),
    p6.named('p6'),
    p7.named('p7'),
    p8.named('p8'),
    p9.named('p9'),
    p10.named('p10'),
    p11.named('p11'),
    p12.named('p12'),
    p14.named('p14'),
    p16.named('p16'),
  ].lock;

  @override
  List<EdgeInsets> get props => namedProps.map((named) => named.value).toList();
}

class ThemeEdgeInsetsDataExtension
    extends ThemeExtension<ThemeEdgeInsetsDataExtension> {
  const ThemeEdgeInsetsDataExtension({required this.edgeInsets});

  final ThemeEdgeInsetsData edgeInsets;

  @override
  ThemeEdgeInsetsDataExtension copyWith({ThemeEdgeInsetsData? edgeInsets}) {
    return ThemeEdgeInsetsDataExtension(
      edgeInsets: edgeInsets ?? this.edgeInsets,
    );
  }

  @override
  ThemeEdgeInsetsDataExtension lerp(
    ThemeExtension<ThemeEdgeInsetsDataExtension>? other,
    double t,
  ) {
    final scopedOther = other as ThemeEdgeInsetsDataExtension?;

    return ThemeEdgeInsetsDataExtension(
      edgeInsets: ThemeEdgeInsetsData(
        p0_5:
            EdgeInsets.lerp(edgeInsets.p0_5, scopedOther?.edgeInsets.p0_5, t) ??
            .zero,
        p1:
            EdgeInsets.lerp(edgeInsets.p1, scopedOther?.edgeInsets.p1, t) ??
            .zero,
        p1_5:
            EdgeInsets.lerp(edgeInsets.p1_5, scopedOther?.edgeInsets.p1_5, t) ??
            .zero,
        p2:
            EdgeInsets.lerp(edgeInsets.p2, scopedOther?.edgeInsets.p2, t) ??
            .zero,
        p2_5:
            EdgeInsets.lerp(edgeInsets.p2_5, scopedOther?.edgeInsets.p2_5, t) ??
            .zero,
        p3:
            EdgeInsets.lerp(edgeInsets.p3, scopedOther?.edgeInsets.p3, t) ??
            .zero,
        p3_5:
            EdgeInsets.lerp(edgeInsets.p3_5, scopedOther?.edgeInsets.p3_5, t) ??
            .zero,
        p4:
            EdgeInsets.lerp(edgeInsets.p4, scopedOther?.edgeInsets.p4, t) ??
            .zero,
        p5:
            EdgeInsets.lerp(edgeInsets.p5, scopedOther?.edgeInsets.p5, t) ??
            .zero,
        p6:
            EdgeInsets.lerp(edgeInsets.p6, scopedOther?.edgeInsets.p6, t) ??
            .zero,
        p7:
            EdgeInsets.lerp(edgeInsets.p7, scopedOther?.edgeInsets.p7, t) ??
            .zero,
        p8:
            EdgeInsets.lerp(edgeInsets.p8, scopedOther?.edgeInsets.p8, t) ??
            .zero,
        p9:
            EdgeInsets.lerp(edgeInsets.p9, scopedOther?.edgeInsets.p9, t) ??
            .zero,
        p10:
            EdgeInsets.lerp(edgeInsets.p10, scopedOther?.edgeInsets.p10, t) ??
            .zero,
        p11:
            EdgeInsets.lerp(edgeInsets.p11, scopedOther?.edgeInsets.p11, t) ??
            .zero,
        p12:
            EdgeInsets.lerp(edgeInsets.p12, scopedOther?.edgeInsets.p12, t) ??
            .zero,
        p14:
            EdgeInsets.lerp(edgeInsets.p14, scopedOther?.edgeInsets.p14, t) ??
            .zero,
        p16:
            EdgeInsets.lerp(edgeInsets.p16, scopedOther?.edgeInsets.p16, t) ??
            .zero,
      ),
    );
  }
}

extension EdgeInsetsX on EdgeInsets {
  EdgeInsets get verticalOnly => copyWith(left: 0, right: 0);

  EdgeInsets get horizontalOnly => copyWith(top: 0, bottom: 0);

  EdgeInsets get leftOnly => copyWith(top: 0, right: 0, bottom: 0);

  EdgeInsets get topOnly => copyWith(left: 0, right: 0, bottom: 0);

  EdgeInsets get bottomOnly => copyWith(left: 0, top: 0, right: 0);

  EdgeInsets get rightOnly => copyWith(left: 0, top: 0, bottom: 0);
}
