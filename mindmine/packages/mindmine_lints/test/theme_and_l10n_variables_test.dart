// test_reflective_loader finds the tests by the `test_` prefix of the names.
// ignore_for_file: non_constant_identifier_names

import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:mindmine_lints/src/theme_and_l10n_variables.dart';
import 'package:test_reflective_loader/test_reflective_loader.dart';

import 'helpers/lint_rule_test_case.dart';

void main() => defineReflectiveTests(ThemeAndL10nVariablesTest);

@reflectiveTest
class ThemeAndL10nVariablesTest extends LintRuleTest {
  @override
  AbstractAnalysisRule get ruleUnderTest => ThemeAndL10nVariables();

  static const _l10n = '''
import 'package:flutter/material.dart';

class Strings {
  String get title => 'Title';
}

extension Localization on BuildContext {
  Strings get l10n => Strings();
}
''';

  Future<void> test_reports_inline_calls_in_build() async {
    const code =
        '''
$_l10n
class Title extends StatelessWidget {
  const Title();

  @override
  Widget build(BuildContext context) {
    print(Theme.of(context).colors);
    return Text(context.l10n.title);
  }
}
''';
    await assertDiagnostics(code, [
      lintAt(code, 'Theme.of(context)'),
      lintAt(code, 'Text(context.l10n', 'context.l10n'),
    ]);
  }

  Future<void> test_reports_the_theme_of_material_ui() async {
    const code = r'''
import 'package:material_ui/material_ui.dart';

class Title extends StatelessWidget {
  const Title();

  @override
  Widget build(BuildContext context) => Text('${Theme.of(context).colors}');
}
''';
    await assertDiagnostics(code, [lintAt(code, 'Theme.of(context)')]);
  }

  Future<void> test_reports_a_variable_with_another_name() async {
    const code =
        '''
$_l10n
class Title extends StatelessWidget {
  const Title();

  @override
  Widget build(BuildContext context) {
    final appTheme = Theme.of(context);
    return Text('\${appTheme.colors}');
  }
}
''';
    await assertDiagnostics(code, [lintAt(code, 'Theme.of(context)')]);
  }

  Future<void> test_accepts_variables_closures_and_other_methods() async {
    await assertNoDiagnostics('''
$_l10n
class Title extends StatelessWidget {
  const Title();

  String _label(BuildContext context) => context.l10n.title;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final builder = (BuildContext inner) => Text(inner.l10n.title);
    print(builder);
    return Text('\${l10n.title} \${theme.colors} \${_label(context)}');
  }
}
''');
  }
}
