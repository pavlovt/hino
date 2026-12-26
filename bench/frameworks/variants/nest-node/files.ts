import { FileInterceptor } from '@nestjs/platform-node'
import { multerFiles } from '../nest/multer-files.js'

export const FileController = multerFiles(FileInterceptor)
