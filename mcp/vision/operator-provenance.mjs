// The evaluation runner starts a separate MCP process after the Qwen session.
// This setting is never accepted from tool arguments or supplied to Qwen.
export const operatorActor=()=>process.env.TFLEX_TEST_OPERATOR==='codex'?'test_operator_codex':'human';
export const evaluationReader=()=>process.env.TFLEX_TEST_READER==='1';

export function verifiedOperatorActor(actor){
 return actor==='human'||actor==='test_operator_codex'&&(operatorActor()==='test_operator_codex'||evaluationReader());
}
