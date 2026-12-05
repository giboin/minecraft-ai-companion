import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:analyzer_testing/analysis_rule/analysis_rule.dart';
// analyzer_testing returns this type from `lint` but does not export it.
// ignore: implementation_imports
import 'package:analyzer_testing/src/analysis_rule/pub_package_resolution.dart'
    show ExpectedDiagnostic;

abstract class LintRuleTest extends AnalysisRuleTest {
  AbstractAnalysisRule get ruleUnderTest;

  @override
  void setUp() {
    rule = ruleUnderTest;
    newPackage('flutter')
      ..addFile('lib/widgets.dart', _flutterWidgets)
      ..addFile('lib/material.dart', _flutterMaterial);
    newPackage('riverpod').addFile('lib/riverpod.dart', _riverpod);
    newPackage('equatable').addFile('lib/equatable.dart', _equatable);
    newPackage('material_ui').addFile('lib/material_ui.dart', _materialUi);
    newPackage('flutter_animate')
        .addFile('lib/flutter_animate.dart', _flutterAnimate);
    super.setUp();
  }

  ExpectedDiagnostic lintAt(String code, String context, [String? reported]) {
    final reportedText = reported ?? context;
    return lint(
      code.indexOf(context) + context.indexOf(reportedText),
      reportedText.length,
    );
  }
}

const _flutterWidgets = '''
abstract class BuildContext {}

abstract class Widget {
  const Widget();
}

abstract class StatelessWidget extends Widget {
  const StatelessWidget();

  Widget build(BuildContext context);
}

abstract class StatefulWidget extends Widget {
  const StatefulWidget();

  State createState();
}

abstract class State<T extends StatefulWidget> {
  BuildContext get context => throw UnimplementedError();

  Widget build(BuildContext context);
}

abstract class InheritedWidget extends Widget {
  const InheritedWidget();
}

class Text extends StatelessWidget {
  const Text(this.data);

  final String data;

  @override
  Widget build(BuildContext context) => this;
}

abstract class MediaQuery {
  static bool disableAnimationsOf(BuildContext context) => false;

  static bool? maybeDisableAnimationsOf(BuildContext context) => null;
}

class AnimationController {}

abstract class ImplicitlyAnimatedWidget extends StatefulWidget {
  const ImplicitlyAnimatedWidget({required this.duration});

  final Duration duration;
}

class AnimatedScale extends ImplicitlyAnimatedWidget {
  const AnimatedScale({required super.duration, required this.child});

  final Widget child;

  @override
  State createState() => throw UnimplementedError();
}

class AnimatedSwitcher extends StatefulWidget {
  const AnimatedSwitcher({required this.child});

  final Widget child;

  @override
  State createState() => throw UnimplementedError();
}

class ScrollController {
  Future<void> animateTo(double offset) async {}
}

class Canvas {
  void drawCircle() {}
}

abstract class CustomPainter {
  void paint(Canvas canvas);
}
''';

const _flutterMaterial = '''
export 'widgets.dart';

import 'widgets.dart';

class ThemeData {
  int get colors => 0;
}

abstract class Theme {
  static ThemeData of(BuildContext context) => ThemeData();
}
''';

const _materialUi = '''
export 'package:flutter/widgets.dart';

import 'package:flutter/widgets.dart';

class ThemeData {
  int get colors => 0;
}

abstract class Theme {
  static ThemeData of(BuildContext context) => ThemeData();
}
''';

const _equatable = '''
abstract class Equatable {
  const Equatable();

  List<Object?> get props;
}
''';

const _riverpod = '''
sealed class AsyncValue<T> {
  const AsyncValue();
}

class AsyncData<T> extends AsyncValue<T> {
  const AsyncData(this.value);

  final T value;
}
''';

const _flutterAnimate = '''
import 'package:flutter/widgets.dart';

class Animate extends StatelessWidget {
  const Animate({required this.child, this.target, this.onComplete});

  final Widget child;
  final double? target;
  final void Function()? onComplete;

  @override
  Widget build(BuildContext context) => child;
}

extension AnimateWidget on Widget {
  Animate animate({double? target, void Function()? onComplete}) =>
      Animate(child: this, target: target, onComplete: onComplete);
}
''';
