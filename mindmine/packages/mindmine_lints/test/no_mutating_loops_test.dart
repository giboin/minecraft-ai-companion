// test_reflective_loader finds the tests by the `test_` prefix of the names.
// ignore_for_file: non_constant_identifier_names

import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:mindmine_lints/src/no_mutating_loops.dart';
import 'package:test_reflective_loader/test_reflective_loader.dart';

import 'helpers/lint_rule_test_case.dart';

void main() => defineReflectiveTests(NoMutatingLoopsTest);

@reflectiveTest
class NoMutatingLoopsTest extends LintRuleTest {
  @override
  AbstractAnalysisRule get ruleUnderTest => NoMutatingLoops();

  Future<void> test_reports_a_loop_that_changes_an_outside_variable() async {
    const code = '''
int total(List<int> prices) {
  var total = 0;
  for (final price in prices) {
    total += price;
  }
  return total;
}
''';
    await assertDiagnostics(code, [lintAt(code, 'for')]);
  }

  Future<void> test_reports_a_loop_that_adds_to_an_outside_list() async {
    const code = '''
List<int> doubled(List<int> prices) {
  final doubled = <int>[];
  var index = 0;
  while (index < prices.length) {
    doubled.add(prices[index] * 2);
    index++;
  }
  return doubled;
}
''';
    await assertDiagnostics(code, [lintAt(code, 'while')]);
  }

  Future<void> test_reports_a_loop_that_changes_a_field() async {
    const code = '''
class Counter {
  int count = 0;

  void addAll(List<int> values) {
    for (final value in values) {
      count = count + value;
    }
  }
}
''';
    await assertDiagnostics(code, [lintAt(code, 'for')]);
  }

  Future<void> test_reports_a_cascade_and_a_queue() async {
    const code = '''
import 'dart:collection';

void collect(LinkedHashSet<int> seen, List<int> result) {
  while (seen.length < 3) {
    seen.add(seen.length);
  }
  for (final value in [1, 2]) {
    result
      ..add(value)
      ..add(value * 2);
  }
}
''';
    await assertDiagnostics(code, [lintAt(code, 'while'), lintAt(code, 'for')]);
  }

  Future<void> test_reports_a_setter_on_an_outside_object() async {
    const code = '''
class Style {
  int color = 0;
}

void paintAll(Style style, List<int> colors) {
  for (final color in colors) {
    style.color = color;
  }
}
''';
    await assertDiagnostics(code, [lintAt(code, 'for')]);
  }

  Future<void> test_accepts_a_setter_on_an_object_made_in_the_loop() async {
    await assertNoDiagnostics('''
class Style {
  int color = 0;
}

void paintAll(List<int> colors) {
  for (final color in colors) {
    final style = Style();
    style.color = color;
    print(style);
  }
}
''');
  }

  Future<void>
  test_accepts_a_change_of_a_variable_declared_in_the_loop() async {
    await assertNoDiagnostics(r'''
void printAll(List<int> values) {
  for (var index = 0; index < values.length; index++) {
    var label = 'value';
    label += '$index';
    print(label);
  }
}
''');
  }

  Future<void> test_accepts_a_collection_for_and_a_generator() async {
    await assertNoDiagnostics('''
List<int> doubled(List<int> prices) => [for (final price in prices) price * 2];

Iterable<int> runningTotals(List<int> prices) sync* {
  var total = 0;
  for (final price in prices) {
    total += price;
    yield total;
  }
}
''');
  }

  Future<void> test_accepts_a_change_in_a_closure() async {
    await assertNoDiagnostics('''
void register(void Function() callback) {}

void registerAll(List<int> values) {
  var last = 0;
  for (final value in values) {
    register(() => last = value);
  }
  print(last);
}
''');
  }

  Future<void> test_accepts_a_loop_in_a_painter() async {
    await assertNoDiagnostics('''
import 'package:flutter/widgets.dart';

class DotsPainter extends CustomPainter {
  @override
  void paint(Canvas canvas) {
    var count = 0;
    while (count < 3) {
      canvas.drawCircle();
      count++;
    }
  }
}

void paintDots(Canvas canvas) {
  var count = 0;
  while (count < 3) {
    count++;
  }
}
''');
  }
}
