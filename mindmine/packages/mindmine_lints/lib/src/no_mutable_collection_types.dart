// Protects against a `List`, `Set` or `Map` in a declaration. Anybody that
// receives such a collection can change it, and its `==` compares the
// identity, so a provider or a widget sees no change when the content
// changes.
//
// Problem:
//   class Order {
//     const Order(this.tickets);
//
//     final List<Ticket> tickets;
//   }
//
// Fix:
//   class Order {
//     const Order(this.tickets);
//
//     final IList<Ticket> tickets;
//   }
//
// The rule ignores the signatures of the `@override` methods, because the
// parent type sets them, the JSON maps (`Map<String, dynamic>`) and the
// tests, because their helpers copy the signatures of the test packages.

import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:analyzer/analysis_rule/rule_context.dart';
import 'package:analyzer/analysis_rule/rule_visitor_registry.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/dart/element/element.dart';
import 'package:analyzer/dart/element/type.dart';
import 'package:analyzer/error/error.dart';
import 'package:mindmine_lints/src/nodes.dart';
import 'package:mindmine_lints/src/types.dart';

class NoMutableCollectionTypes extends AnalysisRule {
  NoMutableCollectionTypes()
    : super(name: code.lowerCaseName, description: code.problemMessage);

  static const code = LintCode(
    'no_mutable_collection_types',
    'This declaration uses a mutable collection.',
    correctionMessage: 'Use IList, ISet or IMap.',
  );

  @override
  DiagnosticCode get diagnosticCode => code;

  @override
  void registerNodeProcessors(
    RuleVisitorRegistry registry,
    RuleContext context,
  ) {
    if (context.isInTestDirectory) return;
    registry.addNamedType(this, _Visitor(this));
  }
}

class _Visitor extends SimpleAstVisitor<void> {
  const _Visitor(this.rule);

  final AnalysisRule rule;

  @override
  void visitNamedType(NamedType node) {
    if (!isCoreCollection(node.type) || _isJson(node.type)) return;
    final declaration = _declarationOf(node);
    if (declaration == null || _isOverride(declaration)) return;
    rule.reportAtNode(node);
  }
}

bool _isJson(DartType? type) => switch (type) {
  InterfaceType(
    element: InterfaceElement(name: 'Map'),
    typeArguments: [final key, final value],
  ) =>
    key.isDartCoreString &&
        (value is DynamicType ||
            (value.isDartCoreObject && value.nullabilitySuffix == .question)),
  _ => false,
};

AstNode? _declarationOf(NamedType type) {
  final owner = type.parent?.thisOrAncestorMatching(
    (node) =>
        node is! TypeAnnotation &&
        node is! TypeArgumentList &&
        node is! FormalParameterList &&
        node is! RecordTypeAnnotationField &&
        node is! RecordTypeAnnotationNamedFields &&
        node is! TypeParameter &&
        node is! TypeParameterList,
  );
  return switch (owner) {
    VariableDeclarationList() ||
    FormalParameter() ||
    MethodDeclaration() ||
    FunctionDeclaration() ||
    TypeAlias() => owner,
    _ => null,
  };
}

bool _isOverride(AstNode declaration) {
  final annotatedDeclaration = switch (declaration) {
    FormalParameter() => declaration.thisOrAncestorOfType<MethodDeclaration>(),
    VariableDeclarationList(parent: final FieldDeclaration field) => field,
    _ => declaration,
  };

  return annotatedDeclaration is AnnotatedNode &&
      hasOverrideAnnotation(annotatedDeclaration);
}
