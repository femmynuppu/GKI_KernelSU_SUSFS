// A disposable ARM64 Linux guest. No NIC, shared directory or persistent disk.
import Foundation
import Virtualization

final class Shutdown: NSObject, VZVirtualMachineDelegate {
    func guestDidStop(_ virtualMachine: VZVirtualMachine) {
        exit(EXIT_SUCCESS)
    }
    func virtualMachine(_ virtualMachine: VZVirtualMachine, didStopWithError error: Error) {
        FileHandle.standardError.write(Data("\(error)\n".utf8))
        exit(EXIT_FAILURE)
    }
}
guard CommandLine.arguments.count == 3 && VZVirtualMachine.isSupported else {
    fatalError("Requires Apple silicon and Virtualization.framework")
}
let configuration = VZVirtualMachineConfiguration()
let loader = VZLinuxBootLoader(kernelURL: URL(fileURLWithPath: CommandLine.arguments[1]))
loader.initialRamdiskURL = URL(fileURLWithPath: CommandLine.arguments[2])
loader.commandLine = "console=hvc0 rdinit=/init quiet panic=-1"
configuration.bootLoader = loader
configuration.cpuCount = 2
configuration.memorySize = 512 * 1024 * 1024
configuration.entropyDevices = [VZVirtioEntropyDeviceConfiguration()]
let port = VZVirtioConsoleDeviceSerialPortConfiguration()
port.attachment = VZFileHandleSerialPortAttachment(fileHandleForReading: nil,
                                                   fileHandleForWriting: FileHandle.standardOutput)
configuration.serialPorts = [port]
try configuration.validate()
let vm = VZVirtualMachine(configuration: configuration)
let delegate = Shutdown()
vm.delegate = delegate
vm.start { result in
    if case let .failure(error) = result {
        FileHandle.standardError.write(Data("\(error)\n".utf8))
        exit(EXIT_FAILURE)
    }
}
DispatchQueue.main.asyncAfter(deadline: .now() + 100) {
    FileHandle.standardError.write(Data("Guest timeout\n".utf8))
    exit(EXIT_FAILURE)
}
RunLoop.main.run()
