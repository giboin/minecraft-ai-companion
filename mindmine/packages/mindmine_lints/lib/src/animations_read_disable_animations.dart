// Protects against an animation that plays when the user asks the system
// to reduce the motion. Each class that starts an animation reads
// `MediaQuery.disableAnimationsOf`.
//
// Problem:
//   class _Gift extends StatelessWidget {
//     @override
//     Widget build(BuildContext context) => icon.animate().shake();
//   }
//
// Fix:
//   class _Gift extends StatelessWidget {
//     @override
//     Widget build(BuildContext context) {
//       final disableAnimations = MediaQuery.disableAnimationsOf(context);
//       return disableAnimations ? icon : icon.animate().shake();
//     }
//   }
//
// The rule looks in a widget or a state for:
// - an `AnimationController`, a `Ticker` or a call to `createTicker`;
// - an animated widget (`AnimatedScale`, `TweenAnimationBuilder`,
//   `AnimatedSwitcher`, `AnimatedSize`, ...);
// - a flutter_animate animation;
// - a call to `animateTo` or `animateToPage` on a scroll controller, and an
//   `AnimatedMapController`.
// A motion class that is not a widget receives the value from its widget,
// so the rule ignores it. One read of the value in a class accepts all the
// animations of this class: the rule does not check that each animation
// uses the value.

import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:analyzer/analysis_rule/rule_context.dart';
import 'package:analyzer/analysis_rule/rule_visitor_registry.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/error/error.dart';
import 'package:mindmine_lints/src/nodes.dart';
import 'package:mindmine_lints/src/types.dart';

class AnimationsReadDisableAnimations extends AnalysisRule {
  AnimationsReadDisableAnimations()
    : super(name: code.lowerCaseName, description: code.problemMessage);

  static const code = LintCode(
    'animations_read_disable_animations',
    'This class starts an animation and does not read '
        'MediaQuery.disableAnimationsOf.',
    correctionMessage:
        'Read MediaQuery.disableAnimationsOf and skip the animation when it '
        'is true.',
  );

  @override
  DiagnosticCode get diagnosticCode => code;

  @override
  void registerNodeProcessors(
    RuleVisitorRegistry registry,
    RuleContext context,
  ) {
    if (context.isInTestDirectory) return;
    registry.addClassDeclaration(this, _Visitor(this));
  }
}

class _Visitor extends SimpleAstVisitor<void> {
  const _Visitor(this.rule);

  final AnalysisRule rule;

  @override
  void visitClassDeclaration(ClassDeclaration node) {
    final type = node.declaredFragment?.element.thisType;
    final isWidgetOrState =
        isTypeFromPackage(type, 'Widget', flutterPackage) ||
        isTypeFromPackage(type, 'State', flutterPackage);
    if (!isWidgetOrState) return;
    final descendants = descendantsOf(node).toList();
    final readsDisableAnimations = descendants
        .whereType<MethodInvocation>()
        .any(
          (invocation) => const {
            'disableAnimationsOf',
            'maybeDisableAnimationsOf',
          }.contains(invocation.methodName.name),
        );
    if (readsDisableAnimations) return;
    final firstAnimation = descendants
        .whereType<Expression>()
        .where(_isAnimation)
        .firstOrNull;
    if (firstAnimation != null) rule.reportAtNode(firstAnimation);
  }
}

const _animatedWidgets = {
  'ImplicitlyAnimatedWidget',
  'AnimatedSwitcher',
  'AnimatedSize',
  'AnimatedCrossFade',
  'AnimatedList',
};

bool _isAnimation(Expression expression) => switch (expression) {
  InstanceCreationExpression(:final staticType) =>
    _animatedWidgets.any(
          (name) => isTypeFromPackage(staticType, name, flutterPackage),
        ) ||
        isTypeFromPackage(staticType, 'AnimationController', flutterPackage) ||
        isTypeFromPackage(staticType, 'Ticker', flutterPackage) ||
        isTypeFromPackage(staticType, 'Animate', flutterAnimatePackage) ||
        isTypeFromPackage(
          staticType,
          'AnimatedMapController',
          'flutter_map_animations',
        ),
  MethodInvocation(:final methodName, :final realTarget) => switch (methodName
      .name) {
    'animate' => isElementFromPackage(
      methodName.element,
      flutterAnimatePackage,
    ),
    'createTicker' => isElementFromPackage(methodName.element, flutterPackage),
    'animateTo' || 'animateToPage' => isTypeFromPackage(
      realTarget?.staticType,
      'ScrollController',
      flutterPackage,
    ),
    _ => false,
  },
  _ => false,
};
