// test_reflective_loader finds the tests by the `test_` prefix of the names.
// ignore_for_file: non_constant_identifier_names

import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:mindmine_lints/src/animations_read_disable_animations.dart';
import 'package:test_reflective_loader/test_reflective_loader.dart';

import 'helpers/lint_rule_test_case.dart';

void main() => defineReflectiveTests(AnimationsReadDisableAnimationsTest);

@reflectiveTest
class AnimationsReadDisableAnimationsTest extends LintRuleTest {
  @override
  AbstractAnalysisRule get ruleUnderTest => AnimationsReadDisableAnimations();

  Future<void> test_reports_an_implicit_animation() async {
    const animation =
        "const AnimatedScale(duration: Duration.zero, child: Text('Pop'))";
    const code =
        '''
import 'package:flutter/widgets.dart';

class Pop extends StatelessWidget {
  const Pop();

  @override
  Widget build(BuildContext context) => $animation;
}
''';
    await assertDiagnostics(code, [lintAt(code, animation)]);
  }

  Future<void> test_reports_a_controller_and_flutter_animate() async {
    const code = '''
import 'package:flutter/widgets.dart';
import 'package:flutter_animate/flutter_animate.dart';

class Shake extends StatefulWidget {
  const Shake();

  @override
  State createState() => _ShakeState();
}

class _ShakeState extends State<Shake> {
  final controller = AnimationController();

  @override
  Widget build(BuildContext context) => const Text('Shake').animate();
}
''';
    await assertDiagnostics(code, [lintAt(code, 'AnimationController()')]);
  }

  Future<void> test_reports_a_switcher_and_a_scroll_animation() async {
    const code = '''
import 'package:flutter/widgets.dart';

class Switcher extends StatelessWidget {
  const Switcher();

  @override
  Widget build(BuildContext context) =>
      const AnimatedSwitcher(child: Text('Switch'));
}

class Scroller extends StatelessWidget {
  const Scroller(this.controller);

  final ScrollController controller;

  void scrollToTop() => controller.animateTo(0);

  @override
  Widget build(BuildContext context) => const Text('Scroll');
}
''';
    await assertDiagnostics(code, [
      lintAt(code, "const AnimatedSwitcher(child: Text('Switch'))"),
      lintAt(code, 'controller.animateTo(0)'),
    ]);
  }

  Future<void> test_accepts_a_class_that_reads_the_setting() async {
    await assertNoDiagnostics('''
import 'package:flutter/widgets.dart';

class Pop extends StatelessWidget {
  const Pop();

  @override
  Widget build(BuildContext context) {
    final disableAnimations = MediaQuery.disableAnimationsOf(context);
    return AnimatedScale(
      duration: disableAnimations ? Duration.zero : const Duration(seconds: 1),
      child: const Text('Pop'),
    );
  }
}

class Press extends StatelessWidget {
  const Press();

  @override
  Widget build(BuildContext context) {
    if (MediaQuery.maybeDisableAnimationsOf(context) ?? false) {
      return const Text('Press');
    }
    return const AnimatedScale(duration: Duration.zero, child: Text('Press'));
  }
}
''');
  }

  Future<void> test_accepts_a_motion_class_that_is_not_a_widget() async {
    await assertNoDiagnostics('''
import 'package:flutter/widgets.dart';

class Motion {
  final controller = AnimationController();
}
''');
  }
}
