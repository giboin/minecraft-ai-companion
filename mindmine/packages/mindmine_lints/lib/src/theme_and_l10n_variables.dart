// Protects against a call to `Theme.of(context)` or `context.l10n` in the
// middle of a build method. One variable at the top of the build method
// makes the dependencies of the widget easy to see and gives short lines.
// A closure in the build method, for example a `builder`, can have a
// different context, so the rule ignores it.
//
// Problem:
//   Text(context.l10n.title, style: Theme.of(context).textTheme.titleLarge)
//
// Fix:
//   final theme = Theme.of(context);
//   final l10n = context.l10n;
//   ...
//   Text(l10n.title, style: theme.textTheme.titleLarge)

import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:analyzer/analysis_rule/rule_context.dart';
import 'package:analyzer/analysis_rule/rule_visitor_registry.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/error/error.dart';
import 'package:mindmine_lints/src/types.dart';

const _l10nName = 'l10n';
const _l10nExpression = 'context.l10n';

class ThemeAndL10nVariables extends AnalysisRule {
  ThemeAndL10nVariables()
    : super(name: code.lowerCaseName, description: code.problemMessage);

  static const code = LintCode(
    'theme_and_l10n_variables',
    "Put '{0}' in a variable '{1}' at the top of the build method.",
    correctionMessage: "Write 'final {1} = {0};' and use '{1}'.",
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
      ..addPrefixedIdentifier(this, visitor)
      ..addPropertyAccess(this, visitor);
  }
}

class _Visitor extends SimpleAstVisitor<void> {
  const _Visitor(this.rule);

  final AnalysisRule rule;

  @override
  void visitMethodInvocation(MethodInvocation node) {
    final target = node.target;
    final isThemeOf =
        node.methodName.name == 'of' &&
        target is SimpleIdentifier &&
        target.name == 'Theme' &&
        (isElementFromPackage(target.element, flutterPackage) ||
            isElementFromPackage(target.element, materialUiPackage));
    if (isThemeOf) _check(node, 'theme', 'Theme.of(context)');
  }

  @override
  void visitPrefixedIdentifier(PrefixedIdentifier node) {
    if (node.identifier.name == _l10nName && _isContext(node.prefix)) {
      _check(node, _l10nName, _l10nExpression);
    }
  }

  @override
  void visitPropertyAccess(PropertyAccess node) {
    final target = node.target;
    if (node.propertyName.name == _l10nName &&
        target != null &&
        _isContext(target)) {
      _check(node, _l10nName, _l10nExpression);
    }
  }

  void _check(Expression node, String variableName, String expression) {
    final enclosingMethod = node.thisOrAncestorOfType<FunctionBody>()?.parent;
    final isInBuildMethod =
        enclosingMethod is MethodDeclaration &&
        enclosingMethod.name.lexeme == 'build';
    if (!isInBuildMethod) return;
    final parent = node.parent;
    final isInVariable =
        parent is VariableDeclaration && parent.name.lexeme == variableName;
    if (!isInVariable) {
      rule.reportAtNode(node, arguments: [expression, variableName]);
    }
  }
}

bool _isContext(Expression expression) =>
    isTypeFromPackage(expression.staticType, 'BuildContext', flutterPackage);
