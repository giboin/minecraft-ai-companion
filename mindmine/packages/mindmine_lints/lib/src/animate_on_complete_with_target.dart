// Protects against a side effect in the `onComplete` of a flutter_animate
// animation that has a `target`. flutter_animate calls `onComplete` at mount
// and after each change of `target`, so the side effect also runs at mount.
//
// Problem:
//   child.animate(target: isRevealed ? 1 : 0, onComplete: (_) => openGift())
//
// Fix: use an implicit widget, because its `onEnd` does not run at mount.
//   TweenAnimationBuilder<double>(
//     tween: Tween(end: isRevealed ? 1 : 0),
//     duration: revealDuration,
//     onEnd: openGift,
//     builder: (context, value, child) => ...,
//   )

import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:analyzer/analysis_rule/rule_context.dart';
import 'package:analyzer/analysis_rule/rule_visitor_registry.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/dart/element/element.dart';
import 'package:analyzer/error/error.dart';
import 'package:mindmine_lints/src/types.dart';

class AnimateOnCompleteWithTarget extends AnalysisRule {
  AnimateOnCompleteWithTarget()
    : super(name: code.lowerCaseName, description: code.problemMessage);

  static const code = LintCode(
    'animate_on_complete_with_target',
    'flutter_animate also calls this onComplete at mount.',
    correctionMessage:
        'Use an implicit widget and start the next step in its onEnd.',
  );

  @override
  DiagnosticCode get diagnosticCode => code;

  @override
  void registerNodeProcessors(
    RuleVisitorRegistry registry,
    RuleContext context,
  ) {
    final visitor = _Visitor(this);
    registry
      ..addMethodInvocation(this, visitor)
      ..addInstanceCreationExpression(this, visitor);
  }
}

class _Visitor extends SimpleAstVisitor<void> {
  const _Visitor(this.rule);

  final AnalysisRule rule;

  @override
  void visitMethodInvocation(MethodInvocation node) =>
      _check(node.methodName.element, node.argumentList);

  @override
  void visitInstanceCreationExpression(InstanceCreationExpression node) =>
      _check(node.constructorName.element, node.argumentList);

  void _check(Element? element, ArgumentList arguments) {
    final namedArguments = arguments.arguments.whereType<NamedArgument>();
    final hasTarget = namedArguments.any(
      (argument) => argument.name.lexeme == 'target',
    );
    final onCompleteArgument = namedArguments
        .where((argument) => argument.name.lexeme == 'onComplete')
        .firstOrNull;
    if (hasTarget &&
        onCompleteArgument != null &&
        isElementFromPackage(element, flutterAnimatePackage)) {
      rule.reportAtNode(onCompleteArgument);
    }
  }
}
