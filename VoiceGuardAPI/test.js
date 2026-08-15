const dotenv = require('dotenv');
dotenv.config();

const { transcribeAudio } = require('./dist/services/assemblyAIService.js');
const { getAuriginScore } = require('./dist/services/auriginService.js');

async function test() {
  console.log('AURIGIN_API_KEY:', !!process.env.AURIGIN_API_KEY);
  console.log('ASSEMBLYAI_API_KEY:', !!process.env.ASSEMBLYAI_API_KEY);
  
  const buf = Buffer.alloc(1000); // 1kb dummy buffer
  try {
    console.log('Calling AssemblyAI...');
    const result = await transcribeAudio(buf);
    console.log('Assembly result:', result);
  } catch(e) {
    console.log('Assembly exception:', e);
  }

  try {
    console.log('Calling Aurigin...');
    const result2 = await getAuriginScore(buf, 'audio/mpeg', 'test.mp3');
    console.log('Aurigin result:', result2);
  } catch(e) {
    console.log('Aurigin exception:', e);
  }
}
test();
